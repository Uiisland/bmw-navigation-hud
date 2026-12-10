'use strict';

// Pixel matte used by the WinPlay HUD preview, with its default controls.
function createJunctionMatte(w, h) {
  const energy = new Float32Array(w * h);
  const luminance = new Uint8Array(w * h);
  const beforeSmoothing = new Uint8ClampedArray(w*h*4);
  const seeds = new Uint8Array(w * h);
  const distances = new Uint8Array(w * h);
  const enclosed = new Uint8Array(w * h);
  const routePixels = new Uint8Array(w * h);
  const blueEdges = new Uint8Array(w * h);
  const darkSignEdges = new Uint8Array(w * h);
  const redSignEdges = new Uint8Array(w * h);
  const noticeDistance = new Uint8Array(w * h);
  const routeCenter = new Float32Array(h);
  const straightLeft = new Int16Array(h);
  const straightRight = new Int16Array(h);
  const connectedRoute = new Uint8Array(w*h);
  const routeQueue = new Int32Array(w*h);
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  function stabilizeStraightRoute(pixels) {
    straightLeft.fill(-1);
    straightRight.fill(-1);
    for(let y=0;y<h;y++){
      if(routeCenter[y]<0) continue;
      const row=y*w;
      const center=Math.round(routeCenter[y]);
      let x=center;
      for(let d=0;d<=5;d++){
        if(routePixels[row+center-d]===1){x=center-d;break;}
        if(routePixels[row+center+d]===1){x=center+d;break;}
      }
      if(routePixels[row+x]!==1) continue;
      let l=x, r=x;
      while(l>0 && routePixels[row+l-1]===1) l--;
      while(r+1<w && routePixels[row+r+1]===1) r++;
      if(r-l<2 || r-l>20) continue;
      let parallel=false;
      for(let d=3;d<=20;d++){
        const a=l-d, b=r+d;
        if((a>0 && routePixels[row+a]===1 && routePixels[row+a-1]===1) ||
          (b+1<w && routePixels[row+b]===1 && routePixels[row+b+1]===1)) {
          parallel=true;
          break;
        }
      }
      if(parallel) continue;
      straightLeft[y]=l;
      straightRight[y]=r;
    }
    for(let y=2;y<h-2;y++){
      const l=straightLeft[y], r=straightRight[y];
      if(l<0 || straightLeft[y-2]<0 || straightLeft[y-1]<0 ||
        straightLeft[y+1]<0 || straightLeft[y+2]<0) continue;
      const l0=straightLeft[y-2], l1=straightLeft[y+2];
      const r0=straightRight[y-2], r1=straightRight[y+2];
      if(Math.abs(l0-l1)>2 || Math.abs(r0-r1)>2 ||
        Math.abs(straightLeft[y-1]-straightLeft[y+1])>2 ||
        Math.abs(straightRight[y-1]-straightRight[y+1])>2) continue;
      const targetLeft=Math.round((l0+straightLeft[y-1]+straightLeft[y+1]+l1)/4);
      const targetRight=Math.round((r0+straightRight[y-1]+straightRight[y+1]+r1)/4);
      if(Math.abs(targetLeft-l)>2 || Math.abs(targetRight-r)>2) continue;
      const row=y*w;
      if(pixels[(row+l)*4+3]<175 || pixels[(row+r)*4+3]<175) continue;
      for(let x=Math.min(l,targetLeft);x<=Math.max(r,targetRight);x++){
        const j=(row+x)*4;
        if(x<targetLeft || x>targetRight) {
          pixels[j+3]*=.26;
        } else if((x<l || x>r) && pixels[j+3]<160){
          const sourceIndex=(row+clamp(x,l,r))*4;
          pixels[j]=pixels[sourceIndex];
          pixels[j+1]=pixels[sourceIndex+1];
          pixels[j+2]=pixels[sourceIndex+2];
          pixels[j+3]=pixels[sourceIndex+3]*.82;
        }
      }
    }
  }

  function smoothMaskEdges(pixels, left, top, width, height) {
    beforeSmoothing.set(pixels);
    for(let y=top+1;y<top+height-1;y++){
      for(let x=left+1;x<left+width-1;x++){
        const i=y*w+x;
        const j=i*4;
        const a=beforeSmoothing[j-1], b=beforeSmoothing[j+7];
        const c=beforeSmoothing[j-4*w+3], d=beforeSmoothing[j+4*w+3];
        const alpha=beforeSmoothing[j+3];
        const lo=Math.min(alpha,a,b,c,d), hi=Math.max(alpha,a,b,c,d);
        const coloredRoute=(beforeSmoothing[j+1]-beforeSmoothing[j]>44 ||
          beforeSmoothing[j+2]-beforeSmoothing[j]>52);
        const colorEdge=coloredRoute && alpha>=180 &&
          Math.max(Math.abs(luminance[i-1]-luminance[i+1]),Math.abs(luminance[i-w]-luminance[i+w]))>65;
        if(hi<160 || (hi-lo<72 && !colorEdge)) continue;
        // Preserve continuous narrow strokes and avoid expanding isolated specks.
        if(!colorEdge && alpha>=200 && (Math.min(a,b)>=160 || Math.min(c,d)>=160)) continue;
        if(alpha<12 && Number(a>=160)+Number(b>=160)+Number(c>=160)+Number(d>=160)<2) continue;
        const centerWeight=colorEdge?12:5;
        const total=centerWeight*alpha + a+b+c+d;
        if(!total) continue;
        for(let channel=0;channel<3;channel++){
          const q=j+channel;
          pixels[q]=(centerWeight*alpha*beforeSmoothing[q] +
            a*beforeSmoothing[q-4] + b*beforeSmoothing[q+4] +
            c*beforeSmoothing[q-4*w] + d*beforeSmoothing[q+4*w])/total;
        }
        pixels[j+3]=total/(centerWeight+4);
      }
    }
  }
  function markEnclosedDetails(lineCount, lineLength, lineStep, pixelStep, maxGap, flag, anchors, threshold) {
    for (let line=0;line<lineCount;line++) {
      const start=line*lineStep;
      let previous=-1;
      for (let point=0;point<lineLength;point++) {
        if (anchors[start+point*pixelStep]<threshold) continue;
        const gap=point-previous;
        if (previous>=0 && gap>1 && gap<=maxGap) {
          for (let inner=previous+1;inner<point;inner++) enclosed[start+inner*pixelStep]|=flag;
        }
        previous=point;
      }
    }
  }

  function traceRoute(left, top, width, height) {
    routeCenter.fill(-1);
    const xMin=left+Math.floor(width*.09), xMax=left+Math.floor(width*.88);
    const start=top+Math.floor(height*.79);
    const stride=Math.max(4,Math.round(height*.023));
    const reach=Math.max(12,Math.round(width*.14));
    let x=left+width*.48, last=-1, count=0;
    for(let y=start;y>=top+stride;y-=stride) {
      let candidate=-1, best=0;
      const range=count ? (last-y>stride*3 ? reach*.55 : reach) : width*.24;
      for(let col=Math.max(xMin,Math.round(x-range));col<=Math.min(xMax,Math.round(x+range));col++){
        let hits=0;
        for(let row=y-stride+1;row<=y;row++){
          const i=row*w+col;
          hits+=Number(routePixels[i-1]!==0)+Number(routePixels[i]!==0)+Number(routePixels[i+1]!==0);
        }
        if(hits<stride*.85) continue;
        const score=hits-Math.abs(col-x)*.28;
        if(score>best){best=score;candidate=col;}
      }
      if(candidate<0) {
        if(last>=0 && last-y>stride*7) break;
        if(last<0 && start-y>stride*9) break;
        continue;
      }
      const next=count ? .2*x+.8*candidate : candidate;
      if(last>=0) {
        for(let row=y;row<=last;row++) routeCenter[row]=next+(x-next)*(row-y)/(last-y);
      } else {
        for(let row=y;row<=Math.min(y+stride*2,top+height-1);row++) routeCenter[row]=next;
      }
      last=y;
      x=next;
      count++;
    }
    return count*stride>=height*.42;
  }

  // Follow colored pixels in two dimensions, so horizontal exits stay part of
  // the route even where a row-by-row centerline no longer follows the turn.
  function connectRoute(width) {
    connectedRoute.fill(0);
    let head=0, tail=0;
    function add(i) {
      if (!routePixels[i] || connectedRoute[i]) return;
      connectedRoute[i]=1;
      routeQueue[tail++]=i;
    }
    let first=-1, last=-1;
    for(let row=0;row<h;row++){
      if(routeCenter[row]<0) continue;
      if(first<0) first=row;
      last=row;
      const x=Math.round(routeCenter[row]);
      for(let col=Math.max(0,x-6);col<=Math.min(w-1,x+6);col++) add(row*w+col);
    }
    while(head<tail){
      const i=routeQueue[head++];
      const x=i%w;
      for(let d=1;d<=3;d++){
        if(x>=d) add(i-d);
        if(x+d<w) add(i+d);
        if(i>=d*w) add(i-d*w);
        if(i+d*w<connectedRoute.length) add(i+d*w);
      }
      if(i>=w){if(x>0)add(i-w-1);if(x+1<w)add(i-w+1);}
      if(i+w<connectedRoute.length){if(x>0)add(i+w-1);if(x+1<w)add(i+w+1);}
      // Road labels can cover a short section of a horizontal turn. Bridge the
      // search between same-height samples while preserving only source pixels.
      if((x>0 && routePixels[i-1]) || (x+1<w && routePixels[i+1])) {
        const gap=Math.max(8,Math.round(width*.11));
        for(const direction of [-1,1]){
          if(x+direction*3<0 || x+direction*3>=w || routePixels[i+direction*3]) continue;
          for(let d=4;d<=gap;d++){
            const col=x+direction*d;
            if(col<3 || col>=w-3) break;
            let continuation=-1;
            for(let dy=-4;dy<=4;dy++){
              const next=i+direction*d+dy*w;
              if(routePixels[next]===1 && routePixels[next+direction]===1 &&
                routePixels[next+direction*2]===1 && routePixels[next+direction*3]===1){
                continuation=next;
                break;
              }
            }
            if(continuation>=0){add(continuation);break;}
          }
        }
      }
    }
    return {first,last};
  }

  return function apply(p) {
    const leftEdge=0, topEdge=0, dw=w, dh=h;
    const preserve=true, corridor=true, softEdge=true, findRoute=true;
    let lightSamples=0, samples=0;
    for(let row=topEdge+3;row<topEdge+dh;row+=7){
      for(let col=leftEdge+3;col<leftEdge+dw;col+=7){
        const j=(row*w+col)*4;
        if(!p[j+3]) continue;
        samples++;
        if(p[j]>143 && p[j+1]>160 && p[j+2]>139) lightSamples++;
      }
    }
    const daylight=samples>0 && lightSamples/samples>.46;
    // Route-colored pixels get priority. Surrounding original pixels stay visible
    // with a soft falloff so overlap from labels and signals is still readable.
    for (let i=0,j=0; i<energy.length; i++,j+=4) {
      const r=p[j], g=p[j+1], b=p[j+2];
      luminance[i]=(54*r+183*g+19*b)>>8;
      const green=daylight?Math.min(g-r-58,g-b+5,g-62):Math.min(g-r-21,g-b+4,g-67);
      const blue=daylight?Math.min(b-r-46,b-g-12,177-r,204-g):Math.min(b-r-28,b-g-12);
      const red=Math.min(r-g,r-b)-(daylight?64:38);
      energy[i] = clamp(Math.max(green/36,blue/45,red/45),0,1);
      seeds[i] = energy[i] > 0.42 ? 1 : 0;
      if(daylight) {
        blueEdges[i]=blue>15 && b>125 ? 1 : 0;
        const navy=b>r+13 && g>r+5;
        const burgundy=r>g+14 && r>b+9;
        darkSignEdges[i]=luminance[i]<112 && (navy || burgundy) ? 1 : 0;
        redSignEdges[i]=r>123 && r-g>57 && r-b>46 ? 1 : 0;
      }
      if(findRoute) routePixels[i]=(daylight?green>4:(g>76 && g-r>34 && g-b>1)) ? 1 : blue>18 ? 2 : 0;
    }
    distances.fill(8);
    for(let i=0;i<distances.length;i++){
      const x=i%w;
      const supported=seeds[i] && ((x>0 && seeds[i-1]) || (x<w-1 && seeds[i+1]));
      if(supported) distances[i]=0;
      else {
        if(x>0) distances[i]=Math.min(distances[i],distances[i-1]+1);
        if(i>=w) distances[i]=Math.min(distances[i],distances[i-w]+1);
      }
    }
    for(let i=distances.length-1;i>=0;i--){
      if(i%w<w-1) distances[i]=Math.min(distances[i],distances[i+1]+1);
      if(i+w<distances.length) distances[i]=Math.min(distances[i],distances[i+w]+1);
    }
    if (daylight || preserve) {
      enclosed.fill(0);
      // Fill short dark gaps in bright outlines, such as lettering in a
      // distance sign or the windscreen inside a light vehicle icon.
      const anchors=daylight?blueEdges:luminance;
      const threshold=daylight?1:164;
      const horizontalGap=daylight?clamp(Math.round(dw*.1),16,23):clamp(Math.round(dw*.035),5,15);
      markEnclosedDetails(h,w,w,1,horizontalGap,1,anchors,threshold);
      markEnclosedDetails(w,h,1,w,clamp(Math.round(dh*(daylight?.067:.045)),6,23),2,anchors,threshold);
      if (daylight && preserve) {
        markEnclosedDetails(h,w,w,1,20,4,darkSignEdges,1);
        markEnclosedDetails(w,h,1,w,19,8,darkSignEdges,1);
        markEnclosedDetails(h,w,w,1,27,16,redSignEdges,1);
        markEnclosedDetails(w,h,1,w,27,32,redSignEdges,1);
        for(let row=0;row<h;row++){
          let distance=255;
          for(let col=w-1;col>=0;col--){
            const i=row*w+col;
            distance=redSignEdges[i]?0:Math.min(255,distance+1);
            noticeDistance[i]=distance;
          }
          distance=255;
          for(let col=0;col<w;col++){
            const i=row*w+col;
            distance=noticeDistance[i]===0?0:Math.min(255,distance+1);
            noticeDistance[i]=Math.min(distance,noticeDistance[i]);
          }
        }
      }
    }
    const traced=findRoute && traceRoute(leftEdge,topEdge,dw,dh);
    const span=traced && corridor ? connectRoute(dw) : null;
    const margin=Math.max(14,dw*.13);
    const fade=0.92;
    const floor=0;
    for(let i=0,j=0;i<energy.length;i++,j+=4){
      if(!p[j+3]) continue;
      const light=luminance[i];
      const center=traced ? routeCenter[Math.floor(i/w)] : -1;
      const offset=center<0 ? Infinity : Math.abs(i%w-center);
      const near=Math.max(0,1-distances[i]/6);
      const vertical=i>=3*w && i+3*w<luminance.length &&
        luminance[i-3*w]>170 && luminance[i+3*w]>170;
      const horizontal=i%w>=3 && i%w<w-3 &&
        luminance[i-3]>170 && luminance[i+3]>170;
      const ink=vertical || horizontal ? 1 : 0;
      const white=clamp((light-150)/53,0,1);
      let detail=Math.max(energy[i]*1.35,white,ink,near*clamp((light-65)/100,0,1));
      let protectedPixel=false;
      if (daylight) {
        const mark=enclosed[i];
        const r=p[j], g=p[j+1], b=p[j+2];
        const arrowFill=(light>=218 && Math.max(r,g,b)-Math.min(r,g,b)<=25 && (mark&3)!==0) ||
          (light>=202 && (mark&3)===3);
        const darkBadge=preserve && darkSignEdges[i]!==0;
        const adjacentInk=preserve && light<135 && distances[i]<=5;
        const routeLabel=preserve && light<163 && offset<Math.max(6,dw*.032);
        const countdownDigit=preserve && (mark&12)!==0;
        const roundSign=preserve && (mark&48)===48;
        const notice=preserve && noticeDistance[i]<Math.max(15,dw*.16) &&
          ((light>=243 && Math.max(r,g,b)-Math.min(r,g,b)<12) || (light<108 && Math.max(r,g,b)-Math.min(r,g,b)<20));
        protectedPixel=arrowFill || darkBadge || adjacentInk || countdownDigit || roundSign || notice || routeLabel;
        detail=Math.max(energy[i]*1.95,protectedPixel?1:0);
      } else if (preserve) {
        const mark=enclosed[i];
        const supportingRow=i>=w && i+w<enclosed.length && (enclosed[i-w]&enclosed[i+w]&1);
        protectedPixel=mark===3 || ((mark&1) && supportingRow && (distances[i]<8 || light<105));
        const context=clamp((light-92)/75,0,.27)*Math.max(0,1-distances[i]/8);
        detail=Math.max(detail,protectedPixel?1:0,context);
      }
      const row=Math.floor(i/w);
      const col=i%w;
      let fadeAmount=0;
      if(span) {
        const guideRow=clamp(row,span.first,span.last);
        const fromRoute=Math.abs(col-routeCenter[guideRow]);
        fadeAmount=fade*clamp((fromRoute-margin)/margin,0,1);
        if(!protectedPixel && !connectedRoute[i] && !(!daylight && white>.75)) detail*=1-fadeAmount;
        if(connectedRoute[i]) detail=Math.max(detail,.86);
      }
      const background=floor*(1-fadeAmount);
      p[j+3]=255*clamp(background+(1-background)*detail,0,1);
    }
    if(softEdge) {
      if(traced) stabilizeStraightRoute(p);
      smoothMaskEdges(p,leftEdge,topEdge,dw,dh);
    }
  };
}

module.exports = {createJunctionMatte};
