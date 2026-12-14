// The first section is also evaluated by make.mjs for the foliage transforms.
let state=1941
const rand=()=> (state=state*16807%2147483647)/2147483647
const R=(a,b)=>a+(b-a)*rand(), {sin,cos,hypot,exp,abs,max,min}=Math
const polar=(a,d,h)=>[d*cos(a),h,d*sin(a)]
const add=(p,q)=>p.map((x,i)=>x+q[i]), mix=(p,q,t)=>p.map((x,i)=>x+t*(q[i]-x))
const instances=[], limbs=[]
function curve(P,n){
 const out=[]
 for(let j=0;j<n;j++){
  let u=j*(P.length-1)/n,i=Math.floor(u),t=u-i
  let a=P[max(0,i-1)],b=P[i],c=P[i+1],d=P[min(P.length-1,i+2)]
  out.push(b.map((x,k)=>x+.5*t*(c[k]-a[k]+t*(2*a[k]-5*x+4*c[k]-d[k]+t*(3*(x-c[k])+d[k]-a[k])))))
 }
 return out.concat([P[P.length-1]])
}
function grow(points,radii,n,sides){
 let path=curve(points,n)
 // Round secondary elbows before placing any of their daughter shoots.
 if(sides===9)for(let pass=0;pass<2;pass++)
  path=path.map((p,i)=>i&&i<n?mix(p,mix(path[i-1],path[i+1],.5),.52):p)
 limbs.push({path,r:curve(radii.map(x=>[x]),n).map(x=>x[0]),sides})
 return path
}
// Each scaffold has its own lean, elbow, and sequence of lateral forks.
const arms=[
 [[.3,2.6,.1],[1,4,.4],[2.6,5.4,.6],[4,6.1,.4],[5.7,6.8,-.1],[7.3,8.6,.2],[9.4,9.6,1.3]],
 [[.1,3.3,.2],[.5,5,1.1],[.6,6.6,2.4],[1.7,8.1,3.7],[3.2,8.9,5.2],[3.6,10.2,6.9],[4,11,8.7]],
 [[-.2,2.7,.2],[-.8,4.1,1],[-2.2,5,2.3],[-3.9,5.9,3],[-5,7.3,4.2],[-5.1,8,5.9],[-6.6,9.1,7.5]],
 [[-.3,3.7,0],[-1.1,5.4,-.2],[-2.7,7.2,-.9],[-4.6,8,-1],[-6.1,8.3,-.8],[-7.6,9.4,-1.6],[-9.2,10.8,-2]],
 [[-.1,3,-.3],[-.3,4.5,-1],[-1.6,5.8,-2.5],[-2.1,7.4,-4.3],[-2,8.1,-6.2],[-3,9.2,-7.5],[-3.4,10,-9.3]],
 [[.3,3.5,-.1],[1,5.1,-.7],[2.4,6.5,-1.6],[3.1,7.4,-3.3],[4.3,8.3,-4.7],[6.1,9.8,-5.4],[7.2,10.2,-6.8]],
 [[0,3.6,0],[-.1,5.6,.1],[.5,7.6,-.4],[.1,9.2,-1],[-.8,10.6,-.7],[-1.2,12,.3],[-.8,13.6,1]]]
arms.forEach((arm,i)=>{
 let core=i===6, a=Math.atan2(arm[6][2],arm[6][0])
 let main=grow(arm,[.88,.76,.59,.50,.39,.29,.165],24,22)
 for(let j=0;j<(core?6:4);j++){
  let p=main[[10,15,20,21,18,14][j]]
  let b=core?j*1.047:a+[.46,-.34,.23,-.1][j]*(i%2?1:-1)+R(-.08,.08)
  let d=core?R(2.3,5.4):[7.9,10.8,13.1,13.6][j]+R(-.9,.9)
  let q=polar(b,d,18.3-.019*d*d+R(-1.25,.38)+.53*sin(4*i+j*3))
  let bend=R(-1.4,1.4)
  let base=j===3?arm[6]:add(mix(p,q,.19),polar(b+1.53,bend*.59,.39))
  let elbow=add(mix(p,q,.43),polar(b+1.53,bend,-.53))
  let shoulder=add(mix(p,q,.7),polar(b-1.26,bend*.19,.19))
  let branch=grow([p,base,elbow,shoulder,add(mix(p,q,.87),polar(b+.8,.35,-.25)),q],[j===3?.24:.315,.226,.186,.149,.108,.069],15,9)
  for(let k=0;k<5;k++){
   let s=branch[[6,9,11,13,15][k]], ang=b+2.4*k+R(-.52,.52)
   let end=add(q,polar(ang,k===4?.44:R(1.8,3.1),R(-1.15,1.15)))
   let mid=add(mix(s,end,.52),polar(ang,R(.15,.7),R(-.45,.38)))
   let twig=grow([s,mid,end],[.125-.012*k,.066,.029],6,5)
   for(let l=0;l<4;l++){
    let foot=twig[3+l], dir=ang+l*2.09+R(-.45,.45)
    let tip=add(end,polar(dir,l===3?.44:R(1.04,1.96),l===3?R(.65,1.4):R(-.56,.72)))
    // Round the shoulders and curl the long outside shoots down.
    let radius=hypot(tip[0],tip[2]), edge=max(0,min(16.45,radius)-12)
    tip[1]=19.35-.017*min(radius,16.7)**2-.097*edge*edge+.42*sin(tip[0]*.75+tip[2]*.46)+
      .42*cos(.76*tip[2])+[-2.7,-1.3,-.48,.12][l]+.45*(tip[1]-q[1])
    let limit=15.81+.39*cos(ang)
    if(radius>limit){tip[0]*=limit/radius;tip[2]*=limit/radius}
    let theta=Math.atan2(tip[2],tip[0])
    let lobe=.76*sin(6*theta+.4)+.42*cos(11*theta)+.31*sin(3*theta)
    tip[1]=max(11.42+.32*sin(dir),tip[1])+min(1,radius/11)*lobe*.84
    if(tip[1]<12.5)tip[1]=12.5+.37*(tip[1]-12.5)
    grow([foot,add(mix(foot,tip,.55),polar(dir,.19,-.19)),tip],[.046,.03,.01],3,4)
    instances.push({position:tip,rotation:[R(-.4,.4),R(0,6.28),R(-.39,.39)],scale:R(.99,1.31)*(1-.16*exp(-.19*(radius-10)**2)*(.5+.5*cos(5*theta)))*(.72+.28*min(1,(radius/14)**2))})
   }
  }
 }
})
// Wood
const wood=part('bark')
function skin(rows,n,width=2){
 let prev,dist=0,last
 for(let j=0;j<rows.length;j++){
  let row=[]
  let ref=rows[j](0)
  if(last)dist+=v3.distance(ref,last)
  last=ref
  for(let k=0;k<=n;k++){
   let a=k*TAU/n
   let p=rows[j](a)
   row.push(wood.vertex(p,null,[k/n*width,dist]))
  }
  if(prev)for(let k=0;k<n;k++){
   let l=k+1
   wood.quad(prev[k],row[k],row[l],prev[l])
  }
  prev=row
 }
}
const grid=[4.696,4.761,4.8,4.821,4.839,4.827,4.795,4.703,4.597,4.644,4.717,4.779,4.804,4.816,4.805,4.768,4.698,4.625,4.619,4.69,4.745,4.771,4.776,4.767,4.728,4.669,4.618,4.61,4.67,4.723,4.75,4.773,4.763,4.705,4.637,4.592,4.614,4.659,4.704,4.724,4.738,4.743,4.717,4.661,4.616,4.587,4.636,4.702,4.713,4.703,4.736,4.712,4.658,4.621,4.561,4.626,4.679,4.679,4.706,4.74,4.701,4.616,4.567,4.574,4.593,4.637,4.637,4.671,4.688,4.647,4.574,4.513,4.566,4.572,4.587,4.591,4.603,4.628,4.611,4.537,4.472]
function ground(x,z){
 let i=Math.floor(x),j=Math.floor(z),k=40+i+j*9
 return lerp(lerp(grid[k],grid[k+1],x-i),lerp(grid[k+9],grid[k+10],x-i),z-j)-4.738
}
const roots=[.08,.87,1.93,2.53,3.34,4.38,5.16,5.68]
skin(curve([[1.57,-.075],[1.49,.16],[1.32,.5],[1.21,1],[1.15,1.6],[1.14,2.4],[1.27,3.4],[1.22,4.1],[.52,4.9]],32).map(([base,y])=>a=>{
 let u=a+.069*sin(1.55*y+a)+.04*y
 let flute=roots.reduce((s,b)=>s+exp(47*(cos(u-b)-1))*(.85+.26*sin(7*b)),0)
 let rid=.014*sin(7*u+3*y)+.035*sin(13*u)+.022*sin(29*u+y)+.014*sin(51*u)
 let r=base+flute*(.079+1.33*exp(-1.64*y))+rid
 let [x,h,z]=polar(a,r,y)
 if(z>.68&&abs(x)<.7)z=lerp(z,1.21,(1-smoothstep(.57,.7,abs(x)))*(1-smoothstep(.34,.52,abs(y-1.5))))
 return [x,h+ground(x,z)*max(0,1-y),z]
}),128,7.6)
roots.forEach((b,i)=>{
 let len=R(3.35,3.94)
 skin(curve([[.65,.6,1.66],[1.28,.42,1.43],[1.78,.325,.83],[2.4,.24,.42],[len-.23,.14,.09],[len,.07,-.03]],18).map(([d,w,h])=>a=>{
  let p=add(polar(b+.104*sin(d*3+i),d,0),polar(b+1.57,w*cos(a)*(1+.12*sin(3*a+d+i)),0))
  p[1]=ground(p[0],p[2])-.055+(h+.055)*(.5+.5*sin(a))
  // Recess the inner crest under the flat bronze seat.
  if(p[2]>.55)p[1]-=.43*(1-smoothstep(.55,.98,abs(p[0])))*smoothstep(.55,1.24,p[1])
  return p
 }),16)
 // Shallow side roots disappear back into the turf.
 let side=i%2?1:-1
 skin(curve([[1.54,0,.22,.29],[1.94,.22,.17,.21],[2.3,.51,.137,.13],[2.64,.81,.081,.066],[2.89,1,.035,-.028]],11).map(([d,offset,w,h])=>a=>{
  let p=add(polar(b,d,0),polar(b+1.57,side*offset+w*cos(a)+.095*sin(4*d+i),0))
  p[1]=ground(p[0],p[2])-.039+(h+.039)*(.5+.5*sin(a))
  return p
 }),10)
})
for(let {path,r,sides} of limbs){
 let n=[1,0,0],phase=R(0,6)
 skin(path.map((p,i)=>{
  let t=v3.normalize(v3.sub(path[min(i+1,path.length-1)],path[max(i-1,0)]))
  let v=v3.normalize(v3.cross(n,t)),u=n=v3.cross(t,v)
  return a=>{
   let f=.065*sin(a*5+phase+i*.17)+.038*sin(a*8-i*.09)
   let pos=add(p,v3.scale(add(v3.scale(u,cos(a)),v3.scale(v,sin(a))),r[i]*(1+f)*(1+(sides>9?.18*exp(-.14*(i-3)**2):.13*exp(-.8*(i-1)**2)))))
   return pos
  }
 }),sides,TAU*r[0])
}
// Cast bronze, inset panel and four studs
function casting(slot,layers){
 const m=part(slot)
 let prev
 for(let [w,h,r,z] of layers){
  let ring=[]
  for(let k=0;k<4;k++)for(let j=0;j<=6;j++){
   let a=(k+j/6)*TAU/4
   ring.push(m.vertex([(k===0||k===3?1:-1)*(w-r)+r*cos(a),1.5+(k<2?1:-1)*(h-r)+r*sin(a),z+.14]))
  }
  if(prev)for(let i=0;i<28;i++){
   let l=(i+1)%28
   m.quad(prev[i],prev[l],ring[l],ring[i])
  }
  prev=ring
 }
 let c=m.vertex([0,1.5,.14+layers[layers.length-1][3]])
 for(let i=0;i<28;i++)m.tri(c,prev[i],prev[(i+1)%28])
}
// Sized for the renderer's own layout of the words (a heading, a rule and two lines), which wants a face about 0.72 as tall as it is wide.
casting('bronze',[[.403,.293,.042,1.066],[.403,.293,.042,1.087],[.396,.286,.036,1.101],[.39,.28,.032,1.104],[.384,.274,.028,1.1]])
casting('patina',[[.382,.272,.028,1.099],[.378,.268,.025,1.102]])
for(let x of [-.353,.353])for(let y of [1.264,1.736])sphere('bronze',[.012,.012,.007],{center:[x,y,1.243],segments:10,rings:6})
