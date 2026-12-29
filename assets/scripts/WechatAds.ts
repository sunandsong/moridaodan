// 微信公众平台 → 流量主 → 广告管理。每个位置独立开关，空字符串不请求广告。
export const AD_UNITS = {
    home: 'adunit-97bcb6c535ee9ab1',   // 首页「关于我们」下方，原生模板广告（20:7 横幅）
    map: 'adunit-f952f3407c1cb6e3',    // 进入选关地图，插屏广告
    start: 'adunit-05411ada0f087d25',  // 进入战斗前，激励广告
    coins: 0,   // 看完解锁本局，不额外发放开局金币
};

type Slot = { ad: any; ready: boolean; dispose: () => void };
type Start = (coins: number) => void;
type Pending = { slot: Slot; start?: Start; phase: 'confirm' | 'loading' | 'showing'; timer?: ReturnType<typeof setTimeout> };
const RETRY = '广告暂不可用，请稍后重试';

/** 微信原生广告盖在游戏画布上。只在切页时改变展示状态，加载回调不能自行弹出广告。 */
export class WechatAds {
    private wx: any;
    private units: typeof AD_UNITS;
    private height: number;
    private page = '';
    private banner: any;
    private map?: Slot;
    private video?: Slot;
    private pending?: Pending;
    private disposed = false;
    bannerBottom = 0; // 横幅下沿的画布坐标，未展示时为 0

    constructor(wx: any, height: number, units = AD_UNITS) {
        this.wx = wx;
        this.units = units;
        this.height = height;
        if (units.map && wx?.createInterstitialAd)
            this.map = this.prepare(() => wx.createInterstitialAd({ adUnitId: units.map }));
        if (units.start && wx?.createRewardedVideoAd && wx.showModal)
            this.video = this.prepare(() => wx.createRewardedVideoAd({
                adUnitId: units.start, disableFallbackSharePage: true,
            }));
    }

    get busy() { return !!this.pending; }

    setPage(page: string, bannerY: number) {
        if (this.disposed || this.page === page) return;
        const previous = this.page;
        this.page = page;
        if (previous === 'home') this.removeBanner();
        if (page === 'home') this.showBanner(bannerY);
        // 打开军械库再返回仍是同一次选关。插屏未就绪则跳过，避免选关中途弹出。
        if (page === 'menu' && previous !== 'shop' && !this.busy && this.available(this.map)) {
            this.pending = { slot: this.map, phase: 'showing' };
            this.show(this.pending);
        }
    }

    private removeBanner() {
        const ad = this.banner;
        this.banner = undefined;
        this.bannerBottom = 0;
        try { ad?.destroy(); } catch (e) { console.warn('[广告] 移除横幅失败', e); }
    }

    private showBanner(bannerY: number) {
        if (!this.units.home || !this.wx?.createCustomAd) return;
        try {
            const win = this.wx.getWindowInfo?.() ?? this.wx.getSystemInfoSync();
            const { windowWidth: w, windowHeight: h } = win;
            if (!(w > 0 && h > 0)) return;
            const scale = this.height / h;
            // 上沿跟随「关于我们」，下方给战绩和版本号留空。无尺寸回调的横幅按 20:7 预留。
            const top = Math.ceil(bannerY / scale);
            const maxBottom = Math.min((this.height - 120) / scale, win.safeArea?.bottom || h);
            const width = Math.min(w, Math.floor((maxBottom - top) * 20 / 7));
            if (width <= 0) return;
            const ad = this.banner = this.wx.createCustomAd({
                adUnitId: this.units.home, adIntervals: 60,
                style: { left: (w - width) / 2, top, width },
            });
            const failed = (e: unknown) => {
                if (ad !== this.banner) return;
                console.warn('[广告] 首页横幅不可用', e);
                this.removeBanner();
            };
            this.bannerBottom = Math.ceil((top + width * 7 / 20) * scale);
            ad.onError(failed);
            ad.onClose?.(() => { if (this.banner === ad) this.removeBanner(); });
            ad.onResize?.((size: { width: number; height: number }) => {
                if (this.banner !== ad || !(size.width > 0 && size.height > 0)) return;
                if (top + size.height > maxBottom || size.width > w) return this.removeBanner();
                ad.style.left = (w - size.width) / 2;
                this.bannerBottom = Math.ceil((top + size.height) * scale);
            });
            Promise.resolve(ad.show()).catch(failed);
        } catch (e) {
            this.removeBanner();
            console.warn('[广告] 创建横幅失败', e);
        }
    }

    // 插屏和激励广告都会在创建和关闭后自动拉取。激励广告是微信全局单例，销毁场景时解绑。
    private prepare(create: () => any): Slot | undefined {
        try {
            const ad = create();
            const slot = { ad, ready: false, dispose: () => {
                ad.offClose?.(close);
                ad.offError?.(error);
                ad.offLoad?.(loaded);
                ad.destroy?.();
            } };
            const loaded = () => { slot.ready = true; };
            const error = (e: unknown) => {
                slot.ready = false;
                const p = this.pending;
                if (p?.slot === slot && p.phase !== 'confirm') this.finish(p, 'failed');
                console.warn('[广告] 暂不可用', e);
            };
            const close = (res?: { isEnded: boolean }) => {
                const p = this.pending;
                if (p?.slot === slot && p.phase === 'showing')
                    this.finish(p, res?.isEnded === true ? 'completed' : 'closed');
            };
            ad.onLoad(loaded);
            ad.onError(error);
            ad.onClose(close);
            return slot;
        } catch (e) {
            console.warn('[广告] 初始化失败', e);
        }
    }

    private available(slot?: Slot): slot is Slot {
        if (!slot) return false;
        if (slot.ready) return true;
        // 拉取失败后为下次机会重试，本次不让玩家等网络。
        try { slot.ad.load().catch(() => {}); } catch { /* 旧版微信 */ }
        return false;
    }

    beforeStart(start: Start) {
        if (this.disposed || this.busy) return;
        if (!this.units.start) return start(0);
        if (!this.video) return this.tip(RETRY);
        const p: Pending = { slot: this.video, start, phase: 'confirm' };
        this.pending = p;
        try {
            this.wx.showModal({
                title: '进入战斗',
                content: '完整观看视频广告后即可进入本局战斗。' +
                    (this.units.coins > 0 ? `开局可获得 ${this.units.coins} 金币。` : ''),
                confirmText: '看广告', cancelText: '取消',
                success: (res: { confirm: boolean }) => {
                    if (this.pending !== p || p.phase !== 'confirm') return;
                    if (!res.confirm) return this.finish(p, 'cancelled');
                    if (p.slot.ready) return this.show(p);
                    this.loadVideo(p);
                },
                fail: () => this.finish(p, 'failed'),
            });
        } catch { this.finish(p, 'failed'); }
    }

    private tip(title: string) {
        this.wx?.showToast?.({ title, icon: 'none' });
    }

    private loadVideo(p: Pending) {
        p.phase = 'loading';
        p.timer = setTimeout(() => this.finish(p, 'failed'), 6000);
        try {
            this.wx.showLoading?.({ title: '广告加载中', mask: true });
            p.slot.ad.load().then(() => {
                if (this.pending !== p || p.phase !== 'loading') return;
                clearTimeout(p.timer);
                this.wx.hideLoading?.();
                this.show(p);
            }, () => this.finish(p, 'failed'));
        } catch { this.finish(p, 'failed'); }
    }

    private show(p: Pending) {
        p.phase = 'showing';
        p.slot.ready = false;
        // 仅为 show 请求设超时。播放时长由微信决定，展示成功后只等用户关闭。
        p.timer = setTimeout(() => this.finish(p, 'failed'), 5000);
        try {
            Promise.resolve(p.slot.ad.show()).then(
                () => clearTimeout(p.timer),
                () => this.finish(p, 'failed'),
            );
        } catch { this.finish(p, 'failed'); }
    }

    private finish(p: Pending, result: 'completed' | 'cancelled' | 'closed' | 'failed') {
        if (this.pending !== p) return;
        clearTimeout(p.timer);
        this.pending = undefined;
        if (p.phase === 'loading') this.wx.hideLoading?.();
        if (!p.start) return;
        // 本局通行只认微信 onClose 的 isEnded，取消、失败和超时都停留在原界面。
        if (result === 'completed') p.start(this.units.coins);
        else if (result === 'closed') this.tip('请看完视频再进入战斗');
        else if (result === 'failed') this.tip(RETRY);
    }

    destroy() {
        this.disposed = true;
        if (this.pending) this.finish(this.pending, 'cancelled');
        this.removeBanner();
        this.map?.dispose();
        this.video?.dispose();
    }
}
