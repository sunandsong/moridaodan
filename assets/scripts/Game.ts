import {
    _decorator, Component, Node, director, Director, Sprite, SpriteFrame, Texture2D,
    ImageAsset, UITransform, input, Input, EventTouch, sys, view, resources, AudioClip, AudioSource,
    ResolutionPolicy, screen, Color, Graphics, gfx, Label, RenderTexture, Camera, RenderRoot2D, dynamicAtlasManager,
} from 'cc';
import { EDITOR } from 'cc/env';
import { createGame } from './GameCore';
import { Cloud } from './Cloud';
import { Track } from './Track';

const { ccclass } = _decorator;

/** 设计分辨率（竖屏），要和 项目设置 → 项目数据 → 设计宽高 保持一致。实际画面高度见 start() 里的 this.gh */
const W = 540;
const H = 960;
/**
 * 离屏画布的清晰度倍数。每帧都要整张重画再整张传给显卡，开销和 倍数² 成正比：
 * 2 = 1080×1920（约 8MB/帧），1.5 = 810×1440（约 4.7MB/帧，少一半多），1 = 540×960（约 2MB/帧）。
 * 手机上用 1：0.5 太糊了。
 */
const MOBILE_SCALE = 1;
const SCALE = sys.isMobile ? MOBILE_SCALE : 2;
/** 版本号：显示在首页公司名后面。每次上传微信前改成这次的版本号 */
const VERSION = '1.0.64';
/** 左上角显示帧率和每帧耗时（查卡顿用），正式发布前改成 false */
const SHOW_FPS = false;
/** 汁液图层用显卡画（RenderTexture 印章）。手机上如果汁液显示不对，改成 false 退回 2D 画布 + 上传的老办法 */
const JUICE_GPU = true;
/** 动态合图开关（手机上如果有贴图显示错乱，改成 false） */
const ATLAS = true;
/** 汁液印章节点用的图层位（主相机看不到它们，只有汁液相机拍） */
const JUICE_LAYER = 1 << 19;
/** 背景音乐的音量（0~1） */
const MUSIC_VOL = 0.35;
/** 各个音效的音量（0~1），没写的是 1 */
const VOL: Record<string, number> = { shoot: 0.3, hit: 0.5, splat: 0.6, click: 0.6, launch: 0.7, coin1: 0.4, coin2: 0.4, coin3: 0.34, coin4: 0.34 };
/** 哪些音效顺带震一下手机（设置里能关）：大爆炸、防线被打重震，普通爆炸中震 */
const VIB: Record<string, string> = { bigboom: 'heavy', hurt: 'heavy', boom: 'medium' };
/** 设置（音乐/音效音量 0~1、震动开关）存在本机，不进云存档 */
const SET_KEY = 'zwll-settings';
/* eslint-disable @typescript-eslint/no-explicit-any */
const wxApi = (): any => (globalThis as any).wx;

/**
 * 把 GameCore 画出来的离屏画布显示成一张全屏贴图，并把触摸事件转发给它。
 * 这个组件不需要手动挂到场景里，见文件末尾的自动挂载。
 */
@ccclass('Game')
export class Game extends Component {
    private game: any = null;
    private canvasEl: HTMLCanvasElement = null!;
    private tex: Texture2D = null!;
    /** 主画布、汁液图层的精灵：空着的时候关掉，手机 GPU 少混合一整屏透明像素 */
    private mainSp: Sprite | null = null;
    private splSp: Sprite | null = null;
    private clips: Record<string, AudioClip> = {};
    private lastPlay: Record<string, number> = {};
    private audio: AudioSource = null!;
    private music: AudioSource | null = null;
    private upTimer: any = null;
    /** 实际画面高度（设计单位）：宽固定 540，高跟着屏幕比例走，长屏手机比 960 高，GameCore 把多出来的高度给天空 */
    private gh = H;
    /** 比 9:16 更宽的屏幕（平板/PC 窗口等）：整个画面横向拉伸铺满，避免两边露出底色或启动页 */
    private stretchX = 1;
    /** 战斗背景：GameCore 只画一次，做成原生贴图垫在游戏画面下面 */
    private bgNode: Node | null = null;
    /** 汁液图层（背景上的一摊摊汁液）：挂在背景下面，有变化才上传，最多每 3 帧一次 */
    private splTex: Texture2D | null = null;
    private splSeen = -1;
    private splWait = 0;
    /** 方块、植物的原生精灵：都挂在 bodies 下面，节点循环复用；每张缓存小图对应一个 SpriteFrame */
    private bodies: Node | null = null;
    private pool: Sprite[] = [];
    private frames = new Map<any, SpriteFrame>();
    private gen = -1;
    /** 顶栏、底栏：两张小贴图，内容变了才上传（[画布, 贴图, 上次上传的版本]） */
    private huds: [any, Texture2D, number][] = [];
    /** 第三步：GameCore 记录器记下的路径用 Graphics（GPU）画；under 物体下面、over 物体上面、scr 最上层 */
    private gfx: Record<string, Graphics> = {};
    private dotLayers: Record<string, Node> = {};
    private dotPools: Record<string, Sprite[]> = {};
    /** 临时贴图（屏幕上的汁液团）：这一帧/上一帧用到的画布，没人用了就把贴图释放掉 */
    private tmpNow = new Set<any>();
    private tmpLast = new Set<any>();
    private splCv: any = null;
    private splReg = new gfx.BufferTextureCopy();
    private juiceCam: Camera | null = null;
    private juiceRoot: Node | null = null;
    private juicePool: Sprite[] = [];
    private juiceN = 0;
    /** 飘字（跟着世界放大/震动）、连杀字（屏幕坐标）的原生精灵 */
    private top: Node | null = null;
    private scr: Node | null = null;
    /** 主画布上面一层：原生金币/火星/奖励数字（金币飞时主画布冻结，只动这一层） */
    private uiFx: Node | null = null;
    private pools: Record<string, Sprite[]> = { top: [], scr: [], ui: [] };
    private colors = new Map<string, Color>();
    private tint = new Color(255, 255, 255, 255);
    private tmpCol = new Color();
    private lastDirty = true;
    private cfg: { music: number; sfx: number; vib: number } = { music: 1, sfx: 1, vib: 1 };
    private lastVib = 0;
    /** 微信/移动端需要在用户手势中先启动一次音频上下文。 */
    private audioUnlocked = false;
    /** 微信真机的音频：直接用 wx.createInnerAudioContext 播（见 initWxAudio）；非微信环境为 null，走上面的 AudioSource */
    private wxAudio: {
        sfxUrls: Record<string, string>;
        musicUrl: string;
        make: () => any;
        pools: Record<string, any[]>;
        next: Record<string, number>;
        music: any | null;
        /** 已经播过背景音乐（进入战斗时置真，离开战斗停掉置假） */
        musicOn: boolean;
        /** onPlay 回调里置真，onPause/onStop/onEnded 里置假，用来发现被后台/电话打断 */
        musicPlaying: boolean;
        lastTry: number;
    } | null = null;

    start() {
        if (ATLAS) dynamicAtlasManager.enabled = true;
        // 适配：屏幕比 9:16 细长（手机）就定宽 540，画面高度跟着屏幕走，整屏铺满不变形；
        // 比 9:16 宽（平板等，不考虑）就定高 960，两边留边
        const ws = screen.windowSize, tall = ws.height / ws.width >= H / W;
        view.setDesignResolutionSize(W, H, tall ? ResolutionPolicy.FIXED_WIDTH : ResolutionPolicy.FIXED_HEIGHT);
        this.gh = tall ? Math.max(H, Math.round(view.getVisibleSize().height / 2) * 2) : H;
        this.stretchX = Math.max(1, view.getVisibleSize().width / W);

        try { Object.assign(this.cfg, JSON.parse(sys.localStorage.getItem(SET_KEY) || '{}')); } catch { /* 坏了就用默认 */ }
        try { Track.init(); } catch { /* 埋点坏了不影响游戏 */ }
        this.initWxAudio();

        const cv = document.createElement('canvas');
        cv.width = W * SCALE;
        cv.height = this.gh * SCALE;
        this.canvasEl = cv;

        this.game = createGame({
            canvas: cv,
            scale: SCALE,
            height: this.gh,
            version: VERSION,
            native: true,
            juiceGPU: JUICE_GPU,
            topBar: this.capsule(),
            settings: {
                get: () => this.cfg,
                set: (c: any) => {
                    Object.assign(this.cfg, c);
                    try { sys.localStorage.setItem(SET_KEY, JSON.stringify(this.cfg)); } catch { /* 存不上就算了 */ }
                    if (this.music) this.music.volume = MUSIC_VOL * this.cfg.music;
                    if (this.wxAudio?.music) this.wxAudio.music.volume = MUSIC_VOL * this.cfg.music;
                },
            },
            vibrate: (t: string) => this.vibrate(t),
            // 结算界面的分享按钮（只在微信里有）
            share: (globalThis as any).wx?.shareAppMessage ? () => (globalThis as any).wx.shareAppMessage(this.shareMsg()) : undefined,
            // 音效：同一个声音 60 毫秒内只响一次，免得一帧里几十只虫子同时死把喇叭炸了
            sfx: (n: string) => {
                if (VIB[n]) this.vibrate(VIB[n]);
                const now = performance.now(), v = (VOL[n] ?? 1) * this.cfg.sfx;
                if (v <= 0 || now - (this.lastPlay[n] || 0) < 60) return;
                if (this.wxAudio) { this.lastPlay[n] = now; this.playWxSfx(n, v); return; }
                const c = this.clips[n];
                if (!c) return;
                this.lastPlay[n] = now;
                this.audio.playOneShot(c, v);
            },
            storage: {
                get: (k: string) => sys.localStorage.getItem(k),
                set: (k: string, v: string) => { sys.localStorage.setItem(k, v); this.upload(v); },
            },
            track: (e: string, d?: Record<string, string | number>) => { try { Track.event(e, d); } catch { /* 埋点坏了不影响游戏 */ } },
        });
        this.game.draw();
        this.initShare();
        if (SHOW_FPS) this.makeFps();
        // 云存档：先拉云端那份和本地合并（取大的），再把合并结果传回去。没网就只用本地，下次存档再传
        if (Cloud.on()) Cloud.call({ action: 'load' })
            .then((r) => Cloud.call({ action: 'save', save: this.game.mergeSave(r.save) }))
            .catch((e) => console.warn('[zwll] 云存档同步失败', e));
        // 音效和背景音乐。微信真机已经在 initWxAudio 里接管了，这里只给浏览器等非微信环境用
        if (!this.wxAudio) {
            // 音效：assets/resources/sfx/ 下的文件，文件名就是 GameCore 里 sfx('名字') 的名字
            this.audio = this.node.addComponent(AudioSource);
            resources.loadDir('sfx', AudioClip, (err, list) => {
                if (err) { console.warn('[zwll] 音效加载失败', err); return; }
                for (const c of list) this.clips[c.name] = c;
            });
            // 背景音乐：assets/resources/music/battle.mp3，只在战斗中循环播放（见 update）
            resources.load('music/battle', AudioClip, (err, clip) => {
                if (err) { console.warn('[zwll] 背景音乐加载失败', err); return; }
                const m = this.music = this.node.addComponent(AudioSource);
                m.clip = clip; m.loop = true; m.volume = MUSIC_VOL * this.cfg.music;
                if (this.audioUnlocked && this.game.inBattle()) m.play();
            });
        }
        // 首页背景图：assets/resources/title-screen-background.png
        resources.load('title-screen-background', ImageAsset, (err, img) => { if (!err) this.game.setHomeBg(img.data); });
        // 首页 Logo：assets/resources/title-logo.png
        resources.load('title-logo', ImageAsset, (err, img) => { if (!err) this.game.setHomeLogo(img.data); });
        // 过关宝箱页：assets/resources/chest/ 下的背景、宝箱开合图、按钮、光芒和金币
        for (const info of resources.getDirWithPath('chest', ImageAsset)) {
            const key = info.path.split('/').pop()!;
            resources.load(info.path, ImageAsset, (err, img) => {
                if (err) { console.warn('[zwll] 宝箱素材加载失败', info.path, err); return; }
                this.game.setChestArt(key, img.data);
            });
        }
        // 选关页：assets/resources/level-select/ 下的背景（bg）和 5 张卡片底板（card-*）
        // 按资源表里的路径逐个加载（ImageAsset 的 name 在构建后是空的，不能拿 name 当 key）
        for (const info of resources.getDirWithPath('level-select', ImageAsset)) {
            const key = info.path.split('/').pop()!;
            resources.load(info.path, ImageAsset, (err, img) => {
                if (err) { console.warn('[zwll] 选关页素材加载失败', info.path, err); return; }
                if (key === 'bg') this.game.setMenuBg(img.data);
                else this.game.setMenuArt(key, img.data);
            });
        }
        // 赤霞藤梯切图：assets/resources/tree-menu/ 下的天空、树干、叶子、节点、Boss 花苞等
        for (const info of resources.getDirWithPath('tree-menu', ImageAsset)) {
            const key = info.path.split('/').pop()!;
            resources.load(info.path, ImageAsset, (err, img) => {
                if (err) { console.warn('[zwll] 藤梯素材加载失败', info.path, err); return; }
                this.game.setTreeArt(key, img.data);
            });
        }

        const tex = new Texture2D();
        tex.image = new ImageAsset(cv);
        this.tex = tex;
        const sf = new SpriteFrame();
        sf.texture = tex;

        const sp = this.mainSp = this.node.addComponent(Sprite);
        sp.sizeMode = Sprite.SizeMode.CUSTOM;
        sp.spriteFrame = sf;
        this.node.getComponent(UITransform)!.setContentSize(W, this.gh);
        this.makeBg();
        // 宽屏：画布和所有挂在 Canvas 下的节点一起横向铺满
        if (this.stretchX !== 1) {
            for (const ch of this.node.parent!.children as any[]) {
                if (ch.getComponent && ch.getComponent(UITransform)) ch.setScale(this.stretchX, ch.scale.y, 1);
            }
        }
        this.prewarmPools();

        input.on(Input.EventType.TOUCH_START, this.onDown, this);
        input.on(Input.EventType.TOUCH_MOVE, this.onMove, this);
        input.on(Input.EventType.TOUCH_END, this.onUp, this);
        input.on(Input.EventType.TOUCH_CANCEL, this.onCancel, this);

        // 方便在浏览器控制台里调试
        (globalThis as any).TS = this.game.debug;
    }

    /** 微信右上角胶囊菜单的位置换算成设计坐标：顶栏按钮和它上下对齐，右边让开它。不在微信里就用默认 */
    /** 微信分享：右上角菜单打开"转发"和"分享到朋友圈"，文案和卡片跟着当前画面走 */
    private initShare() {
        const wx = (globalThis as any).wx;
        if (!wx?.onShareAppMessage) return;
        wx.showShareMenu?.({ withShareTicket: false, menus: ['shareAppMessage', 'shareTimeline'] });
        wx.onShareAppMessage(() => this.shareMsg());
        wx.onShareTimeline?.(() => ({ title: this.game.shareInfo().title, query: 'from=timeline' }));
    }

    private shareMsg() {
        try { Track.event('share', {}); } catch { /* 埋点坏了不影响游戏 */ }
        const info = this.game.shareInfo();
        return { title: info.title, imageUrl: this.shareCard(info), query: 'from=share' };
    }

    /** 现画一张 500x400（微信推荐的 5:4）分享卡片，存成临时图片；画失败就返回空，微信会自动截当前画面 */
    private shareCard(info: any): string | undefined {
        try {
            const wx = (globalThis as any).wx;
            const c = wx.createCanvas();
            c.width = 500;
            c.height = 400;
            this.game.shareCard(c, info);
            return c.toTempFilePathSync({ x: 0, y: 0, width: 500, height: 400, destWidth: 500, destHeight: 400, fileType: 'jpg', quality: 0.9 });
        } catch {
            return undefined;
        }
    }

    private capsule() {
        try {
            const wx = wxApi(), r = wx?.getMenuButtonBoundingClientRect?.(), ww = wx?.getSystemInfoSync?.().windowWidth;
            if (r && r.height > 0 && ww > 0) { const k = W / ww; return { y: r.top * k, h: r.height * k, r: r.left * k - 10 }; }
        } catch { /* 拿不到就用默认 */ }
        return { y: 12, h: 36, r: W - 12 };
    }

    /** 震动（设置里关了就不震；100 毫秒内只震一次，连环爆炸别一直嗡嗡响） */
    private vibrate(type: string) {
        const wx = wxApi(), now = performance.now();
        if (!this.cfg.vib || !wx?.vibrateShort || now - this.lastVib < 100) return;
        this.lastVib = now;
        wx.vibrateShort({ type, fail: () => { /* 老版本微信不认 type，忽略 */ } });
    }

    /**
     * 微信真机的音频：不用引擎的 AudioSource，直接用 wx.createInnerAudioContext。
     * - iOS 开着静音键时 innerAudioContext 默认不出声，必须 setInnerAudioOption 关掉 obeyMuteSwitch；
     * - 部分安卓机要开 useWebAudioImplement 才出声（短 mp3 开了效果也更好）；
     * - 每个音效固定复用两个实例，避免每次 playOneShot 都新建 InnerAudioContext（微信最多同时播 10 个，实例多了还会泄露）。
     * 音频文件路径直接按 resources bundle 的 native 目录拼出来，不经过引擎加载，引擎也就不会额外建一堆空闲的 InnerAudioContext。
     */
    private initWxAudio() {
        const wx = wxApi();
        if (!wx?.createInnerAudioContext) return;
        try {
            wx.setInnerAudioOption?.({ obeyMuteSwitch: false, mixWithOther: true, speakerOn: true });
        } catch { /* 老版本基础库没有这个接口，忽略 */ }
        try {
            const res: any = resources, cfg = res._config || {};
            const base = String(res.base || 'assets/resources').replace(/\/+$/, '');
            const nativeBase = String(cfg.nativeBase || 'native').replace(/^\/+|\/+$/g, '');
            // 构建后音频在 <bundle>/<nativeBase>/<uuid 前两位>/<uuid>.mp3
            const urlOf = (info: any) => `${base}/${nativeBase}/${String(info.uuid).slice(0, 2)}/${info.uuid}.mp3`;
            const fs = wx.getFileSystemManager?.();
            const exists = (p: string) => { try { fs.accessSync(p); return true; } catch { return false; } };
            const sfxUrls: Record<string, string> = {};
            for (const info of res.getDirWithPath('sfx', AudioClip)) {
                const url = urlOf(info);
                if (fs && !exists(url)) { console.warn('[zwll] 找不到音频文件', url); return; }
                sfxUrls[String(info.path).split('/').pop()!] = url;
            }
            const battle = res.getInfoWithPath('music/battle', AudioClip);
            if (!battle) { console.warn('[zwll] 资源表里没有背景音乐'); return; }
            const battleUrl = urlOf(battle);
            if (fs && !exists(battleUrl)) { console.warn('[zwll] 找不到背景音乐文件', battleUrl); return; }
            const make = () => {
                const ctx = wx.createInnerAudioContext({ useWebAudioImplement: true });
                ctx.onError?.((e: any) => console.warn('[zwll] 音频播放出错', e?.errCode, e?.errMsg));
                return ctx;
            };
            this.wxAudio = {
                sfxUrls, musicUrl: battleUrl, make, pools: {}, next: {}, music: null,
                musicOn: false, musicPlaying: false, lastTry: 0,
            };
        } catch (e) {
            this.wxAudio = null;
            console.warn('[zwll] 微信音频初始化失败，退回引擎音频', e);
        }
    }

    /** 微信音效：每个名字最多两个 InnerAudioContext 轮流用，连响时能叠一下 */
    private playWxSfx(name: string, volume: number) {
        const a = this.wxAudio!;
        const url = a.sfxUrls[name];
        if (!url) return;
        const pool = a.pools[name] || (a.pools[name] = []);
        const i = a.next[name] || 0;
        a.next[name] = (i + 1) % 2;
        let ctx = pool[i];
        if (!ctx) {
            ctx = pool[i] = a.make();
            ctx.src = url;
        }
        try {
            ctx.stop();
            ctx.volume = Math.max(0, Math.min(1, volume));
            ctx.play();
        } catch (e) {
            console.warn('[zwll] 音效播放失败', name, e);
        }
    }

    /** 微信背景音乐：进战斗循环播、离开战斗停（下一场从头放）；被后台或电话打断后自动重新 play */
    private wxMusicSync() {
        const a = this.wxAudio!;
        const want = this.game.inBattle() && this.cfg.music > 0;
        if (want) {
            if (!a.music) {
                const ctx = a.music = a.make();
                ctx.src = a.musicUrl;
                ctx.loop = true;
                ctx.volume = MUSIC_VOL * this.cfg.music;
                ctx.onPlay?.(() => { a.musicPlaying = true; });
                ctx.onPause?.(() => { a.musicPlaying = false; });
                ctx.onStop?.(() => { a.musicPlaying = false; });
                ctx.onEnded?.(() => { a.musicPlaying = false; });
            } else {
                a.music.volume = MUSIC_VOL * this.cfg.music;
            }
            const now = performance.now();
            if (!a.musicOn || (!a.musicPlaying && now - a.lastTry > 500)) {
                a.musicOn = true;
                a.lastTry = now;
                try { a.music.play(); } catch (e) { console.warn('[zwll] 背景音乐播放失败', e); }
            }
        } else if (a.musicOn) {
            a.musicOn = false;
            try { a.music?.stop(); } catch { /* 已经停了 */ }
        }
    }

    /** 本地一存档就排一次上传，1.5 秒内连着存只传最后一份 */
    private upload(v: string) {
        if (!Cloud.on()) return;
        clearTimeout(this.upTimer);
        this.upTimer = setTimeout(() => Cloud.call({ action: 'save', save: JSON.parse(v) }).catch((e) => console.warn('[zwll] 上传存档失败', e)), 1500);
    }

    onDestroy() {
        input.off(Input.EventType.TOUCH_START, this.onDown, this);
        input.off(Input.EventType.TOUCH_MOVE, this.onMove, this);
        input.off(Input.EventType.TOUCH_END, this.onUp, this);
        input.off(Input.EventType.TOUCH_CANCEL, this.onCancel, this);
    }

    /** 帧率显示：每半秒刷新一次。FPS = 实际帧率；逻辑 = 每帧 update 里物理 + 绘制 + 上传贴图花的平均毫秒；最慢 = 这半秒里最慢的一帧 */
    private fps: Label | null = null;
    private fpsN = 0;
    private fpsT = 0;
    private fpsMs = 0;
    private fpsMax = 0;
    private makeFps() {
        const tb = this.capsule();
        const n = new Node('Fps');
        n.layer = this.node.layer;
        this.node.parent!.addChild(n);
        const ut = n.addComponent(UITransform);
        ut.setAnchorPoint(0, 0.5);
        ut.setContentSize(520, 70);
        n.setPosition(this.node.position.x - W / 2 + 12, this.node.position.y + this.gh / 2 - (tb.y + tb.h + 108));   // 设置按钮下面，避开 Boss 血条和名字
        const l = this.fps = n.addComponent(Label);
        l.fontSize = 17;
        l.lineHeight = 22;
        l.horizontalAlign = Label.HorizontalAlign.LEFT;
        l.color = new Color(255, 240, 120, 255);
        const lo = l as any;
        lo.enableOutline = true; lo.outlineColor = new Color(0, 0, 0, 255); lo.outlineWidth = 2;
        l.string = 'FPS --';
    }
    private fpsTick(dt: number, ms: number) {
        if (!this.fps) return;
        this.fpsN++; this.fpsT += dt; this.fpsMs += ms;
        if (ms >= this.fpsMax) { this.fpsMax = ms; this.worst = this.cur; }
        this.cur = {};
        if (this.fpsT < 0.5) return;
        const seg = Object.keys(this.seg).map((k) => k + (this.seg[k] / this.fpsN).toFixed(1)).join(' ');
        // DC = 上一帧的 draw call 次数（越少越好，几十以内正常）
        const dc = (director.root as any)?.device?.numDrawCalls ?? '-';
        // 第三行：最慢那一帧的分项（毫秒）+ 那一帧的数量：点 = 圆点/方块精灵，印 = 汁液印章，物 = 方块植物精灵，线 = Graphics 路径
        const w = this.worst, ws = Object.keys(w).map((k) => k[0] === '#' ? k.slice(1) + (w[k] | 0) : k + w[k].toFixed(1)).join(' ');
        this.fps.string = `FPS ${Math.round(this.fpsN / this.fpsT)}  逻辑 ${(this.fpsMs / this.fpsN).toFixed(1)}ms  最慢 ${this.fpsMax.toFixed(0)}ms  DC ${dc}\n${seg}\n最慢帧 ${ws}`;
        this.seg = {};
        this.worst = {};
        this.fpsN = 0; this.fpsT = 0; this.fpsMs = 0; this.fpsMax = 0;
    }

    update(dt: number) {
        const t0 = performance.now();
        this.frame(dt);
        this.fpsTick(dt, performance.now() - t0);
    }

    /** 分项耗时（毫秒，半秒平均）：物理 = step；绘制 = GameCore 画画面；主图 = 主画布上传；汁液 = 汁液图层上传；
     *  物体 = 方块植物精灵；精灵 = 飘字/屏幕字；矢量 = Graphics 图层 + 圆点；顶底 = 顶栏底栏上传 */
    private seg: Record<string, number> = {};
    private segT = 0;
    /** 这一帧各项耗时；这半秒里最慢那一帧的分项单独记下来（爆炸那一下到底卡在哪） */
    private cur: Record<string, number> = {};
    private worst: Record<string, number> = {};
    private lap(k: string) { const t = performance.now(), d = t - this.segT; this.seg[k] = (this.seg[k] || 0) + d; this.cur[k] = (this.cur[k] || 0) + d; this.segT = t; }
    private frame(dt: number) {
        this.segT = performance.now();
        this.game.step(dt);
        this.lap('物理');
        // 背景音乐只在战斗中响：首页、选关、结算、三选一界面都停掉，下一场战斗从头放
        if (this.wxAudio) this.wxMusicSync();
        else {
            const m = this.music;
            if (m) { const on = this.game.inBattle(); if (on && !m.playing) m.play(); else if (!on && m.playing) m.stop(); }
        }
        // 画面没变（选关、关于页静止时）就不重画也不上传，原生精灵也不用动
        if (this.game.draw() === false) return;
        this.lap('绘制');
        // 主画布：这一帧或上一帧画了东西（Boss、着火的物体、全屏界面……）才上传；普通关卡大部分时间整张都不用传
        // cvDirty() = 2 表示画布冻结（金币飞的时候）：不上传，但这一层继续显示上一次的画面
        const dv = this.game.cvDirty(), held = dv === 2, dirty = !!dv && !held;
        if (dirty || (!held && this.lastDirty)) this.tex.uploadData(this.canvasEl);
        // 主画布这一帧和上一帧都没画东西 = 整张透明，干脆不渲染这一层
        if (this.mainSp) this.mainSp.enabled = dirty || held || (!held && this.lastDirty);
        if (this.splSp) this.splSp.enabled = this.game.splN() > 0;
        this.lastDirty = dirty;
        this.lap('主图');
        // 慢镜头放大：背景（连同汁液图层）绕同一个点放大；方块植物再叠上屏幕震动
        const c = this.game.cam(), z = c ? c.z : 1, fx = c ? c.x - W / 2 : 0, fy = c ? this.gh / 2 - c.y : 0, k = this.game.shk();
        const sx = this.stretchX;
        this.bgNode?.setScale(z * sx, z);
        this.bgNode?.setPosition(fx * (1 - z) * sx, fy * (1 - z));
        this.bodies?.setScale(z * sx, z);
        this.bodies?.setPosition((fx * (1 - z) + z * k.x) * sx, fy * (1 - z) - z * k.y);
        this.top?.setScale(z * sx, z);
        this.top?.setPosition((fx * (1 - z) + z * k.x) * sx, fy * (1 - z) - z * k.y);
        if (this.juiceCam) this.syncJuice(); else this.syncSpl();
        this.lap('汁液');
        this.syncBodies();
        this.lap('物体');
        this.syncList(this.game.nat2(), this.top!, this.pools.top, this.game.DY);
        this.syncList(this.game.nat3(), this.scr!, this.pools.scr, 0);
        if (this.uiFx) this.syncList(this.game.nat4(), this.uiFx, this.pools.ui, 0);
        this.lap('精灵');
        const rec = this.game.rec();
        let nd = 0, nc = 0;
        for (const k in rec) { nd += rec[k].dots.length; nc += rec[k].cmds.length; }
        this.cur['#点'] = nd; this.cur['#线'] = nc; this.cur['#物'] = this.game.nat().length;
        for (const k in this.gfx) {
            this.drawRec(this.gfx[k], rec[k].cmds);
            this.syncDots(rec[k].dots, this.dotLayers[k], this.dotPools[k]);
        }
        for (const c of this.tmpLast) if (!this.tmpNow.has(c)) this.dropFrame(c);
        const t = this.tmpLast; this.tmpLast = this.tmpNow; this.tmpNow = t; t.clear();
        this.lap('矢量');
        for (const h of this.huds) if (h[0].v !== h[2]) { h[2] = h[0].v; h[1].uploadData(h[0]); }
        this.lap('顶底');
    }

    /**
     * 显卡画汁液：GameCore 给出这一帧新落下的印章（圆/方块），摆到汁液相机前，
     * 相机不清屏地拍进 RenderTexture，汁液就一层层留在显卡贴图上。印过的印章下一帧收起来。
     * 没有新印章的帧连相机都关掉，一点开销都没有。
     */
    private syncJuice() {
        const cam = this.juiceCam!, list = this.game.stamps(), clr = this.game.splClr();
        this.cur['#印'] = list.length;
        if (!list.length && !clr) {
            for (let i = 0; i < this.juiceN; i++) this.juicePool[i].node.active = false;
            this.juiceN = 0;
            if (cam.enabled) cam.enabled = false;
            return;
        }
        cam.clearFlags = clr ? Camera.ClearFlag.SOLID_COLOR : Camera.ClearFlag.DONT_CLEAR;
        if (!cam.enabled) cam.enabled = true;
        const dotSf = this.frameOf(this.game.dot), sqSf = this.frameOf(this.game.sq);
        let i = 0;
        for (; i < list.length; i++) {
            const d = list[i];
            let sp = this.juicePool[i];
            if (!sp) {
                const n = new Node('Stamp');
                n.layer = JUICE_LAYER;
                this.juiceRoot!.addChild(n);
                sp = this.juicePool[i] = n.addComponent(Sprite);
                sp.sizeMode = Sprite.SizeMode.CUSTOM;
                sp.trim = false;
            }
            const n = sp.node;
            n.active = true;
            const sf = typeof d.t === 'object' ? this.frameOf(d.t) : d.t ? dotSf : sqSf;
            if (sp.spriteFrame !== sf) sp.spriteFrame = sf;
            n.getComponent(UITransform)!.setContentSize(d.w, d.h);
            n.setPosition(d.x - W / 2, H / 2 - d.y);
            n.angle = -d.a * 57.29578;
            sp.color = this.color(d.c, 1);
        }
        for (let j = i; j < this.juiceN; j++) this.juicePool[j].node.active = false;
        this.juiceN = i;
    }

    /** 汁液图层有新内容就重新上传（限速：最多每 3 帧一次，汁液往下流时每帧都在变） */
    private syncSpl() {
        const v = this.game.splV();
        if (v === this.splSeen || --this.splWait > 0) return;
        this.splSeen = v;
        this.splWait = 3;
        const r = this.game.splR();
        if (!r) return;
        const x = r[0], y = r[1], w = r[2] - r[0], h = r[3] - r[1];
        // 改的地方大（换关清空之类）就整张传；平时只把改过的那一小块抠出来传（texSubImage2D）
        if (w * h > W * H * 0.4) { this.splTex!.uploadData(this.game.spl); return; }
        let c = this.splCv;
        if (!c) c = this.splCv = document.createElement('canvas');
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        const g = c.getContext('2d');
        g.clearRect(0, 0, w, h);
        g.drawImage(this.game.spl, x, y, w, h, 0, 0, w, h);
        const reg = this.splReg;
        reg.texOffset.x = x; reg.texOffset.y = y; reg.texOffset.z = 0;
        reg.texExtent.width = w; reg.texExtent.height = h; reg.texExtent.depth = 1;
        director.root!.device.copyTexImagesToTexture([c], this.splTex!.getGFXTexture()!, [reg]);
    }

    /** 释放一张临时画布的贴图：先把所有池子里还挂着它的精灵摘掉，再销毁，免得渲染时拿到已销毁的贴图 */
    private releaseFrame(c: any) {
        const sf = this.frames.get(c);
        if (!sf) return;
        const detach = (list: Sprite[]) => { for (const sp of list) if (sp && sp.spriteFrame === sf) sp.spriteFrame = null; };
        for (const k in this.dotPools) detach(this.dotPools[k]);
        detach(this.pool); detach(this.juicePool); detach(this.pools.top); detach(this.pools.scr); detach(this.pools.ui);
        sf.texture?.destroy();
        sf.destroy();
        this.frames.delete(c);
    }
    private dropFrame(c: any) {
        this.releaseFrame(c);
    }

    /** 把这一帧 GameCore 记下的方块、植物摆成原生精灵 */
    private syncBodies() {
        if (this.gen !== this.game.sprGen()) { // 换关了，方块缓存图全换了，旧贴图释放掉
            this.gen = this.game.sprGen();
            // 先把用过旧贴图的精灵节点整个销毁重建：复用它们会一直显示成黑色剪影（渲染数据还绑着被销毁的贴图）
            for (const sp of this.pool) sp.node.destroy();
            this.pool.length = 0;
            for (const c of [...this.frames.keys()]) if (!c.__keep) this.releaseFrame(c);
            // 开局预热好的缓存图一次传给显卡，免得每样东西第一次出现时卡一下
            for (const c of this.game.warmed()) this.frameOf(c);
        }
        const list = this.game.nat(), dy = this.game.DY, H2 = this.gh / 2;
        for (let i = 0; i < list.length; i++) {
            const d = list[i];
            let sp = this.pool[i];
            if (!sp) {
                const n = new Node('Body');
                n.layer = this.node.layer;
                this.bodies!.addChild(n);
                sp = this.pool[i] = n.addComponent(Sprite);
                sp.sizeMode = Sprite.SizeMode.CUSTOM;
            }
            const n = sp.node;
            if (!n.active) n.active = true;
            const sf = this.frameOf(d.c);
            // 活画布（Boss、着火的物体……）每次重画版本号 +1，变了才重新上传这一小张
            if (d.c.__v !== undefined && (sf as any)._v !== d.c.__v) { (sf as any)._v = d.c.__v; (sf.texture as Texture2D).uploadData(d.c); }
            if (sp.spriteFrame !== sf) sp.spriteFrame = sf;
            // 节点常驻，只改变了的属性：静止的方块植物每帧不用碰引擎（每设一次属性引擎都要重算一遍）
            const m = sp as any;
            if (m._w !== d.w || m._h !== d.h) { m._w = d.w; m._h = d.h; n.getComponent(UITransform)!.setContentSize(d.w, d.h); }
            const px = d.x - W / 2, py = H2 - (d.y + dy);
            if (m._x !== px || m._y !== py) { m._x = px; m._y = py; n.setPosition(px, py); }
            const an = -d.a * 57.29578;
            if (m._a !== an) { m._a = an; n.angle = an; }
        }
        for (let i = list.length; i < this.pool.length; i++) if (this.pool[i].node.active) this.pool[i].node.active = false;
    }

    /** 精灵列表通用版：d.o = 不透明度（0~1，可选）；dy = 世界坐标要往下挪多少（屏幕坐标的列表传 0） */
    private syncList(list: any[], parent: Node, pool: Sprite[], dy: number) {
        const H2 = this.gh / 2;
        for (let i = 0; i < list.length; i++) {
            const d = list[i];
            let sp = pool[i];
            if (!sp) {
                const n = new Node('Spr');
                n.layer = this.node.layer;
                parent.addChild(n);
                sp = pool[i] = n.addComponent(Sprite);
                sp.sizeMode = Sprite.SizeMode.CUSTOM;
            }
            const n = sp.node;
            if (!n.active) n.active = true;
            const sf = this.frameOf(d.c);
            // 活画布（Boss、着火的物体……）每次重画版本号 +1，变了才重新上传这一小张
            if (d.c.__v !== undefined && (sf as any)._v !== d.c.__v) { (sf as any)._v = d.c.__v; (sf.texture as Texture2D).uploadData(d.c); }
            if (sp.spriteFrame !== sf) sp.spriteFrame = sf;
            // 节点常驻，只改变了的属性：静止的方块植物每帧不用碰引擎（每设一次属性引擎都要重算一遍）
            const m = sp as any;
            if (m._w !== d.w || m._h !== d.h) { m._w = d.w; m._h = d.h; n.getComponent(UITransform)!.setContentSize(d.w, d.h); }
            const px = d.x - W / 2, py = H2 - (d.y + dy);
            if (m._x !== px || m._y !== py) { m._x = px; m._y = py; n.setPosition(px, py); }
            const an = -d.a * 57.29578;
            if (m._a !== an) { m._a = an; n.angle = an; }
            const o = Math.round(255 * Math.max(0, Math.min(1, d.o ?? 1)));
            if (m._o !== o) { m._o = o; this.tint.a = o; sp.color = this.tint; }
        }
        for (let i = list.length; i < pool.length; i++) if (pool[i].node.active) pool[i].node.active = false;
    }

    /** 圆点精灵：一张白色圆贴图，按颜色染色、按宽高拉伸（坐标已经是屏幕坐标） */
    private syncDots(list: any[], parent: Node, pool: Sprite[]) {
        const H2 = this.gh / 2, X = W / 2, dotSf = this.frameOf(this.game.dot);
        let i = 0;
        for (; i < list.length; i++) {
            const d = list[i];
            let sp = pool[i];
            if (!sp) {
                const n = new Node('Dot');
                n.layer = this.node.layer;
                parent.addChild(n);
                sp = pool[i] = n.addComponent(Sprite);
                sp.sizeMode = Sprite.SizeMode.CUSTOM;
                sp.trim = false;
            }
            const n = sp.node;
            if (!n.active) n.active = true;
            const sf = d.t ? this.frameOf(d.t) : dotSf;
            if (d.t && d.t.__tmp) this.tmpNow.add(d.t);
            if (sp.spriteFrame !== sf) sp.spriteFrame = sf;
            // 只改变了的：每个属性一改就要让引擎重新算一遍，几百个圆点每帧全设一遍很费
            const m = sp as any;
            if (m._w !== d.w || m._h !== d.h) { m._w = d.w; m._h = d.h; n.getComponent(UITransform)!.setContentSize(d.w, d.h); }
            const px = d.x - X, py = H2 - d.y;
            if (m._x !== px || m._y !== py) { m._x = px; m._y = py; n.setPosition(px, py); }
            const an = -d.a * 57.29578;
            if (m._a !== an) { m._a = an; n.angle = an; }
            if (m._c !== d.c || m._o !== d.o) { m._c = d.c; m._o = d.o; sp.color = this.color(d.c, d.o); }
        }
        for (; i < pool.length; i++) {
            const sp = pool[i];
            if (sp.node.active) sp.node.active = false;
            if (sp.spriteFrame && sp.spriteFrame.isValid === false) sp.spriteFrame = null;
        }
    }

    /** 把记录器的路径用 Graphics 画出来（坐标已经是屏幕坐标，含放大和震动） */
    /** 这一帧的矢量命令和上一帧一模一样就不重画（Graphics 每次重画都要在 CPU 上重新三角化，手机上很贵） */
    private recSig = new Map<Graphics, number>();
    private cmdSig(cmds: any[]) {
        let h = cmds.length * 31;
        for (const c of cmds) {
            const p = c.p;
            h = (h * 33 + p.length) | 0;
            for (let i = 0; i < p.length; i++) h = (h * 33 + ((p[i] * 8) | 0)) | 0;
            h = (h * 33 + ((c.w || 0) * 8 | 0) + ((c.a ?? 1) * 255 | 0)) | 0;
            const col = c.f || c.s || '';
            for (let i = 0; i < col.length; i++) h = (h * 33 + col.charCodeAt(i)) | 0;
        }
        return h;
    }
    private drawRec(g: Graphics, cmds: any[]) {
        const sig = this.cmdSig(cmds);
        if (this.recSig.get(g) === sig) return;
        this.recSig.set(g, sig);
        g.clear();
        const H2 = this.gh / 2, X = W / 2;
        for (const c of cmds) {
            const p = c.p;
            for (let i = 0; i < p.length;) {
                const op = p[i];
                if (op === 0) { g.moveTo(p[i + 1] - X, H2 - p[i + 2]); i += 3; }
                else if (op === 1) { g.lineTo(p[i + 1] - X, H2 - p[i + 2]); i += 3; }
                else if (op === 2) { g.quadraticCurveTo(p[i + 1] - X, H2 - p[i + 2], p[i + 3] - X, H2 - p[i + 4]); i += 5; }
                else { g.close(); i += 1; }
            }
            if (c.f) { g.fillColor = this.color(c.f, c.a); g.fill(); }
            else {
                g.lineWidth = c.w;
                g.lineCap = (c.cap === 'round' ? 1 : c.cap === 'square' ? 2 : 0) as any;
                g.lineJoin = (c.join === 'round' ? 1 : c.join === 'bevel' ? 0 : 2) as any;
                g.strokeColor = this.color(c.s, c.a);
                g.stroke();
            }
        }
    }

    /** CSS 颜色（#rgb / #rrggbb / rgb() / rgba()）× 透明度 → Color，按字符串缓存 */
    private color(css: string, alpha: number): Color {
        let base = this.colors.get(css);
        if (!base) {
            base = new Color(0, 0, 0, 255);
            if (css[0] === '#') {
                const h = css.length === 4 ? css.slice(1).split('').map((x) => x + x).join('') : css.slice(1, 7);
                const n = parseInt(h, 16);
                base.set(n >> 16, (n >> 8) & 255, n & 255, 255);
            } else {
                const v = css.slice(css.indexOf('(') + 1, css.indexOf(')')).split(',').map(Number);
                base.set(v[0] | 0, v[1] | 0, v[2] | 0, Math.round(255 * (v.length > 3 ? v[3] : 1)));
            }
            // 带变化透明度的 rgba(...) 每帧都是新字符串，表不能无限长
            if (this.colors.size > 400) this.colors.clear();
            this.colors.set(css, base);
        }
        // Graphics 的 fillColor/strokeColor 会把值拷走，所以这里复用同一个临时对象
        return this.tmpCol.set(base.r, base.g, base.b, Math.round(base.a * Math.max(0, Math.min(1, alpha))));
    }

    private frameOf(c: any): SpriteFrame {
        // 兜底：画布为空或尺寸为 0 时换成 64x64 的白点画布，避免引擎拿着无效贴图算 UV 报错
        if (!c || !(c.width > 0) || !(c.height > 0)) c = this.game.dot;
        let sf = this.frames.get(c);
        if (sf && sf.isValid === false) { this.frames.delete(c); sf = undefined as any; }
        if (!sf) {
            const t = new Texture2D();
            t.image = new ImageAsset(c);
            sf = new SpriteFrame();
            // 合图：长期不变的小图（圆点、方块、星、植物、文字……）打进动态图集，相邻精灵能合成一次 draw call。
            // 会重画的活画布（__v）、换关就销毁的方块图（没有 __keep）不进，图集里的拷贝不会跟着更新
            sf.packable = ATLAS && !!c.__keep && c.__v === undefined && c.width <= 512 && c.height <= 512;
            sf.texture = t;
            this.frames.set(c, sf);
        }
        return sf;
    }

    /** 战斗背景做成一张原生贴图，插在游戏画面节点下面一层 */
    /** 开局先把精灵节点建好（隐藏着）：第一次大爆炸时一下要新建几百个节点，手机上会卡一大下 */
    private prewarmPools() {
        const fake = (n: number) => { const a: any[] = []; for (let i = 0; i < n; i++) a.push({ x: -9999, y: -9999, w: 1, h: 1, a: 0, c: '#ffffff', o: 0 }); return a; };
        const N: Record<string, number> = { under: 120, over: 500, scr: 120 };
        for (const k in this.dotPools) { this.syncDots(fake(N[k] || 100), this.dotLayers[k], this.dotPools[k]); this.syncDots([], this.dotLayers[k], this.dotPools[k]); }
        if (this.uiFx) {
            const ui: any[] = []; for (let i = 0; i < 28; i++) ui.push({ x: -9999, y: -9999, w: 1, h: 1, a: 0, c: this.game.dot, o: 0 });
            this.syncList(ui, this.uiFx, this.pools.ui, 0); this.syncList([], this.uiFx, this.pools.ui, 0);
        }
        if (this.juiceRoot) {
            for (let i = this.juicePool.length; i < 260; i++) {
                const n = new Node('Stamp');
                n.layer = JUICE_LAYER;
                this.juiceRoot.addChild(n);
                const sp = this.juicePool[i] = n.addComponent(Sprite);
                sp.sizeMode = Sprite.SizeMode.CUSTOM;
                sp.trim = false;
                n.active = false;
            }
        }
    }

    private makeBg() {
        const t = new Texture2D();
        t.image = new ImageAsset(this.game.bg);
        const sf = new SpriteFrame();
        sf.texture = t;
        const n = this.bgNode = new Node('Background');
        n.layer = this.node.layer;
        this.node.parent!.insertChild(n, this.node.getSiblingIndex());
        n.setPosition(this.node.position);
        const sp = n.addComponent(Sprite);
        sp.sizeMode = Sprite.SizeMode.CUSTOM;
        sp.spriteFrame = sf;
        n.getComponent(UITransform)!.setContentSize(W, this.gh);

        // 汁液图层：盖在背景上（跟着背景一起放大），世界坐标 540x960 贴着屏幕底边，85% 不透明
        const ssf = new SpriteFrame();
        ssf.packable = false;
        if (this.game.jgpu) {
            // 显卡汁液：一张 RenderTexture + 一台只拍印章图层的正交相机，放在远离画面的地方
            const rt = new RenderTexture();
            rt.reset({ width: W * SCALE, height: H * SCALE });
            ssf.texture = rt;
            const root = this.juiceRoot = new Node('JuiceStamps');
            root.layer = JUICE_LAYER;
            director.getScene()!.addChild(root);
            root.setPosition(-20000, -20000, 0);
            root.addComponent(UITransform).setContentSize(W, H);
            root.addComponent(RenderRoot2D);
            const cn = new Node('JuiceCam');
            root.addChild(cn);
            cn.setPosition(0, 0, 1000);
            const cam = this.juiceCam = cn.addComponent(Camera);
            cam.projection = Camera.ProjectionType.ORTHO;
            cam.orthoHeight = H / 2;
            cam.near = 1;
            cam.far = 2000;
            cam.visibility = JUICE_LAYER;
            cam.priority = -10;
            cam.clearColor = new Color(0, 0, 0, 0);
            cam.clearFlags = Camera.ClearFlag.SOLID_COLOR;
            cam.targetTexture = rt;
        } else {
            const st = this.splTex = new Texture2D();
            st.image = new ImageAsset(this.game.spl);
            ssf.texture = st;
        }
        const sn = new Node('Splats');
        sn.layer = this.node.layer;
        n.addChild(sn);
        sn.setPosition(0, -this.game.DY / 2);
        const ssp = this.splSp = sn.addComponent(Sprite);
        ssp.sizeMode = Sprite.SizeMode.CUSTOM;
        ssp.spriteFrame = ssf;
        // 2D 画布里每笔已经是 72% 透明；显卡印章是不透明印的，所以整层一起打 72%×85%
        ssp.color = new Color(255, 255, 255, this.game.jgpu ? 156 : 217);
        sn.getComponent(UITransform)!.setContentSize(W, H);

        const layer = (name: string, withTransform = false) => {
            const ln = new Node(name);
            ln.layer = this.node.layer;
            this.node.parent!.insertChild(ln, this.node.getSiblingIndex());
            ln.setPosition(this.node.position);
            ln.addComponent(UITransform);
            return ln;
        };
        // 每个 Graphics 图层上面紧跟一层圆点精灵（粒子、弹道点之类的整圆不走 Graphics，同一张贴图能合批）
        const gfx = (name: string) => {
            const k = name.slice(3).toLowerCase();
            const g = layer(name).addComponent(Graphics);
            this.gfx[k] = g;
            this.dotLayers[k] = layer('Dots' + name.slice(3));
            this.dotPools[k] = [];
            return g;
        };
        // 物体下面的 GPU 图层：飞虫翅膀、绳子、藤蔓
        gfx('GfxUnder');

        // 方块、植物：在背景之上、游戏画布之下
        const bd = this.bodies = new Node('Bodies');
        bd.layer = this.node.layer;
        this.node.parent!.insertChild(bd, this.node.getSiblingIndex());
        bd.setPosition(this.node.position);
        bd.addComponent(UITransform);
        // 物体上面的 GPU 图层：粒子、弹道点、灰尘、拖尾、炮台的小灯；再上面是飘字
        gfx('GfxOver');
        this.top = layer('Floats', true);

        // 顶栏、底栏：在方块植物之上、游戏画布之下（结算/选关的遮罩、设置面板照样能盖住它们）
        const hud = (name: string, c: any, y: number, h: number) => {
            const t = new Texture2D();
            t.image = new ImageAsset(c);
            const f = new SpriteFrame();
            f.packable = false;
            f.texture = t;
            const hn = new Node(name);
            hn.layer = this.node.layer;
            this.node.parent!.insertChild(hn, this.node.getSiblingIndex());
            hn.setPosition(this.node.position.x, this.node.position.y + y);
            const hs = hn.addComponent(Sprite);
            hs.sizeMode = Sprite.SizeMode.CUSTOM;
            hs.spriteFrame = f;
            hn.getComponent(UITransform)!.setContentSize(W, h);
            this.huds.push([c, t, -1]);
        };
        const ht = this.game.hudTop, hb = this.game.hudBot, th = ht.height / SCALE, bh = hb.height / SCALE;
        hud('HudTop', ht, this.gh / 2 - th / 2, th);
        hud('HudBottom', hb, -this.gh / 2 + bh / 2, bh);
        // 最上层 GPU 图层：屏幕闪白、糊在镜头上的汁液；再上面是连杀字
        gfx('GfxScr');
        this.scr = layer('ScreenText');
        // 主画布上面一层（最后加的子节点 = 显示在最上面）：原生金币/奖励数字
        const uf = new Node('UiFx');
        uf.layer = this.node.layer;
        this.node.parent!.addChild(uf);
        uf.setPosition(this.node.position);
        uf.addComponent(UITransform);
        this.uiFx = uf;
    }

    /** Cocos 的界面坐标原点在左下，GameCore 用的是左上，这里换算一下 */
    private pt(e: EventTouch) {
        const p = e.getUILocation();
        const vs = view.getVisibleSize();
        // 宽屏时画面横向拉伸铺满，触摸坐标也按可见宽度换回 540 宽的设计坐标
        return { x: p.x * W / vs.width, y: this.gh - (p.y - (vs.height - this.gh) / 2) };
    }
    private onDown(e: EventTouch) {
        // 首次触摸时主动启动一次 AudioSource，避免微信/移动端拦截后续自动播放（微信真机走 wxAudio，不需要）。
        if (!this.audioUnlocked && !this.wxAudio) {
            this.audioUnlocked = true;
            if (this.music && !this.music.playing) this.music.play();
        }
        const p = this.pt(e); this.game.down(p.x, p.y);
    }
    private onMove(e: EventTouch) { const p = this.pt(e); this.game.move(p.x, p.y); }
    private onUp() { this.game.up(); }
    private onCancel() { this.game.cancel(); }
}

// 自动挂载：场景加载完后，在 Canvas 下面建一个 Game 节点并挂上组件。
// 这样场景文件保持最简单（只有 Canvas 和 Camera），不用在编辑器里手动拖脚本。
if (!EDITOR) {
    director.on(Director.EVENT_AFTER_SCENE_LAUNCH, () => {
        const canvas = director.getScene()?.getChildByName('Canvas');
        if (!canvas || canvas.getChildByName('Game')) return;
        const node = new Node('Game');
        node.layer = canvas.layer;
        canvas.addChild(node);
        node.addComponent(Game);
    });
}
