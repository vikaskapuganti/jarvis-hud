const G=require(require('path').join(__dirname,'..','gestures.js'));
const W=1280,H=720;
for (const pose of ['open','pinch','fist']) {
  const a=G.analyzeHand(G.makeHand(640,360,120,pose,W,H),W,H,false);
  console.log(pose, {pinch:a.pinchDist.toFixed(2), open:a.open, fist:a.fist, openness:a.openness.toFixed(2), ext:a.extendedCount, size:a.size.toFixed(0),
    cursor: (a.pinchDist<0.46?a.pinchPoint:a.indexTip)});
}
