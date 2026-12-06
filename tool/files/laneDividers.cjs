'use strict';

// Draw into the transparent lane overlay, before the phone-selected HUD scale.
function drawDivider(rgba, width, height, center) {
  const thickness = Math.max(1, Math.round(height / 24));
  const dash = Math.max(2, Math.round(height / 5));
  const gap = Math.max(2, Math.round(height / 8));
  const left = center - Math.floor(thickness / 2);
  for (let y = 0; y < height; y++) {
    if (y % (dash + gap) >= dash) continue;
    for (let x = left; x < left + thickness; x++) {
      const i = (y * width + x) * 4;
      if (rgba[i + 3] > 16) continue;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = 200;
      rgba[i + 3] = 220;
    }
  }
}

function separateCapturedLanes(image, spans) {
  // The classifier confirms the strip with two arrows. Recover dim lanes
  // from the same matte, keeping every confirmed compound arrow together.
  const { rgba, width, height, crop } = image;
  const occupied = new Uint8Array(width);
  for (const span of spans) {
    occupied.fill(1, Math.max(0, span.left-crop.x), Math.max(0, span.right+1-crop.x));
  }
  for (let x=0; x<width; x++) {
    if (occupied[x]) continue;
    let ink=0;
    for (let y=0; y<height; y++) {
      const i=(y*width+x)*4;
      if (rgba[i]>25 && rgba[i+3]>80) ink++;
    }
    if (ink>=height*.10) occupied[x]=1;
  }
  const groups=[];
  const minGap=Math.max(3, Math.round(height*.20));
  for (let col=0; col<width; col++) {
    if (!occupied[col]) continue;
    const last=groups[groups.length-1];
    if (last && col-last.right-1<minGap) last.right=col;
    else groups.push({left:col,right:col});
  }
  const lanes=groups.filter(g=>g.right-g.left+1>=Math.max(3,height*.10));
  for (let n=1; n<lanes.length; n++) {
    const x=Math.round((lanes[n-1].right+lanes[n].left)/2);
    drawDivider(rgba, width, height, x);
  }
}

module.exports = { drawDivider, separateCapturedLanes };
