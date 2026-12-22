# 赤霞藤梯 · 2× 切图

以左上角为原点，向下为正。主画布使用 540×960 设计坐标，1080×1920 画布在初始化时设置一次 `ctx.setTransform(2,0,0,2,0,0)`。仅天空不透明。表中尺寸含透明边距，(x,y) 指关卡中心。

| 文件 | 设计尺寸 | PNG 像素 | 建议定位 |
|---|---|---|---|
| bg_sky.png | 540×960 | 1080×1920 | 左上 (0,0)，固定，太阳中心 (424,300) |
| trunk.png | 176×960 | 352×1920 | 左上 (-36,base−960)，向上每 960 重复 |
| leaf_a.png | 96×72 | 192×144 | 橙红，局部叶柄 (8,42) 对准枝端 |
| leaf_b.png | 96×72 | 192×144 | 暖橙，同上 |
| leaf_c.png | 96×72 | 192×144 | 黄绿，同上 |
| leaf_d.png | 96×72 | 192×144 | 深绿，同上 |
| boss_bud.png | 180×180 | 360×360 | 中心 (x,y)，数字放在 (x,y+17) |
| node_empty.png | 84×84 | 168×168 | 中心 (x,y)，完成与当前共用 |
| node_locked.png | 84×84 | 168×168 | 中心 (x,y) |
| node_glow.png | 240×240 | 480×480 | 中心 (x,y)，置于当前底盘下 |
| ribbon_normal.png | 112×32 | 224×64 | 中心 (x,y+33)，含锁定状态 |
| ribbon_current.png | 130×34 | 260×68 | 中心 (x,y+42) |
| ribbon_boss.png | 120×34 | 240×68 | 中心 (x,y+45) |
| badge_check.png | 32×32 | 64×64 | 中心 (x−28,y−24)，BOSS 用 (x−43,y−34) |
| badge_lock.png | 32×32 | 64×64 | 同勾徽章，当前关不画徽章 |
| root.png | 480×150 | 960×300 | 左上 (0,base−50)，根部起笔 (62,base−25) 覆盖树干 |
| title_star.png | 32×32 | 64×64 | 中心 (198,110) 和 (342,110)，可调 globalAlpha |

## 拼装

以下 I 以不含扩展名的文件名索引已加载的 Image。camera 为纵向滚动量，原稿第 31 关居中时为 3300。底盘为保留底边墨线缩至 92%，示例绘制时恢复原稿半径。丝带沿用原稿的可见宽度，文字居中在丝带中心下 1 像素。

```js
function drawTree(ctx, I, camera, current) {
  const center = (img,x,y,w=img.width/2,h=img.height/2) =>
    ctx.drawImage(img,x-w/2,y-h/2,w,h)
  const base = 545 + camera
  ctx.drawImage(I.bg_sky,0,0,540,960)
  for (let bottom=base%960; bottom<=base && bottom<1920; bottom+=960)
    ctx.drawImage(I.trunk,-36,bottom-960,176,960)
  const points = []
  for (let n=Math.max(1,Math.floor(camera/110)-5); n<=Math.ceil(camera/110)+8; n++) {
    const x=255+133*Math.sin(n*1.24), y=485+camera-(n-1)*110
    points.push({x,y,n})
    const a=66+44*Math.sin(n*.85)
    // 在叶子之前按原稿 world() 绘制绿色主藤和通向节点的棕色侧枝。
    for (let i=-2;i<=2;i++) {
      ctx.save()
      ctx.translate(a,y)
      ctx.rotate(.15+i*.54)
      ctx.drawImage(I['leaf_'+'abcd'[(n+i+4)%4]],-8,-42,96,72)
      ctx.restore()
    }
  }
  if (base<1010) ctx.drawImage(I.root,0,base-50,480,150)
  ctx.fillStyle='rgba(28,8,61,'+Math.min(.53,camera/18700)+')'
  ctx.fillRect(0,0,540,960)
  // 在此按 vine() 连接相邻中心，随后画浮尘。
  for (const {x,y,n} of points.reverse()) {
    const boss=n%10===0, now=n===current, done=n<current
    if (now) center(I.node_glow,x,y)
    if (boss) center(I.boss_bud,x,y)
    else {
      const size=84*(now?1.25:1)/.92
      center(done||now?I.node_empty:I.node_locked,x,y,size,size)
    }
    // 此处画数字，普通 31px，当前 41px，BOSS 30px。
    if (!now) center(done?I.badge_check:I.badge_lock,x-(boss?43:28),y-(boss?34:24))
    center(boss?I.ribbon_boss:now?I.ribbon_current:I.ribbon_normal,x,y+(boss?45:now?42:33))
    // 此处画波次或 BOSS 文案。
  }
  // 最后叠加原稿顶部和底部暗色渐变，再绘制标题与星光。
  center(I.title_star,198,110)
  center(I.title_star,342,110)
}
```

动态曲线保留在主画布上。相邻关卡 (x,y) 到 (u,v) 用三次贝塞尔控制点 (x,y−52.8)、(u,v+52.8)，圆端描边依次为 15、10、3.2。已通过路线用 #29151d、#aa652b、#ffe28b，未通过用 #29151d、#46303b、#806052。颗粒已烘入切图，无需再次铺全屏噪声。树根按切图范围收拢，锁定丝带共用普通金边，可降低亮度。

## 重新导出

从仓库根目录运行 `python3 design/infinite-tree/slices/export.py`。需要 Node.js 可加载 @napi-rs/canvas，可通过 NODE_PATH 指定依赖目录。脚本从 concept-1.html 提取原始函数和路径，结合 parts.js 逐张绘制。修改原稿函数结构后需同步检查提取范围。
