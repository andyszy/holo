// Arching compound leaves, with paired folded leaflets
const m=part('leaf'),rand=rng(98),{sin,cos,sqrt}=Math
for(let j=0;j<30;j++){
 let a=j*2.4+rand.range(-.33,.33),f=sqrt((j+.5)/30)
 let L=.54+1.62*f,H=-.48+2.12*(1-f*f)+rand.range(-.35,.35)
 let bend=rand.range(-.32,.32),bank=rand.range(-.72,.72)
 function point(t,w,y=0){
  // Keep leaflet heels on the faceted rachis.
  let i=Math.min(4,Math.floor(t*5)),u=t*5-i
  let arc=lerp(sin(3.14*i/5),sin(3.14*(i+1)/5),u)
  let x=L*t,z=bend*t*t+w*cos(bank)
  return [x*cos(a)-z*sin(a),H*t+.57*arc+w*sin(bank)+y,x*sin(a)+z*cos(a)]
 }
 let tint=rand.range(.59,1)
 function vert(t,w,y,b){return m.vertex(point(t,w,y),null,[t,w],[b*tint*(.53+.66*t),b*tint,b*tint*(1.27-.45*t)])}
 let prev
 for(let k=0;k<=5;k++){
  let t=k/5,row=[vert(t,-.009,0,.55),vert(t,.009,0,.55)]
  if(prev)m.quad(prev[0],prev[1],row[1],row[0])
  prev=row
 }
 for(let k=0;k<5;k++)for(let s of [-1,1]){
  let t=.22+.16*k,w=s*rand.range(.245,.355)*(1-.024*k)
  // A narrow heel, broad outer shoulders and a shallow midrib.
  // Three triangles fanned from the heel; the inner edge stays raised so the leaflet keeps its fold.
  let ring=[vert(t,0,0,.59),
   vert(t+.019,w*.81,.017,.89),vert(t+.129,w,-.014,1),
   vert(t+.191,w*.74,.003,.96),vert(t+.137,w*.41,.062,.9)]
  for(let i=1;i<4;i++)m.tri(ring[0],ring[i],ring[i+1])
 }
}
