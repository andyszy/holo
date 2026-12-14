// Measure the seat behind the frame. Studs and shaders do not affect the fit.
import fs from 'node:fs'
const {hypot,min,max}=Math
const sub=(a,b)=>a.map((v,i)=>v-b[i]),scale=(a,t)=>a.map(v=>v*t),normalize=a=>scale(a,1/hypot(...a)),cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a]
const parts={}
function part(id){
 let pts=[],tri=[]
 return parts[id]??={pts,vertex(p){return pts.push(p)-1},triangles:tri,tri(...t){tri.push(t)},quad(a,b,c,d){tri.push([a,b,c],[a,c,d])}}
}
const lerp=(a,b,t)=>a+(b-a)*t
let kit={part,v3:{distance:(a,b)=>hypot(...sub(a,b)),sub,scale,cross,normalize},lerp,TAU:2*Math.PI,smoothstep:(a,b,t)=>{let u=min(1,max(0,(t-a)/(b-a)));return u*u*(3-2*u)},sphere(){}}
Function(...Object.keys(kit),fs.readFileSync('trunk.js','utf8'))(...Object.values(kit))
let {pts,triangles}=parts.bark
// Clip the bark triangles to the rectangle behind the casting.
let depths=[]
for(let tri of triangles){
 let poly=tri.map(i=>pts[i])
 for(let [axis,sign,limit] of [[0,1,.468],[0,-1,.468],[1,1,1.631],[1,-1,-1.369],[2,-1,-.8]]){
  let out=[]
  poly.forEach((p,i)=>{
   let q=poly[(i+1)%poly.length],a=p[axis]*sign-limit,b=q[axis]*sign-limit
   if(a<=0)out.push(p)
   if(a*b<0)out.push(p.map((v,k)=>lerp(v,q[k],a/(a-b))))
  })
  poly=out
 }
 depths.push(...poly.map(p=>p[2]))
}
console.log('bark z',min(...depths),max(...depths),'bronze z',min(...parts.bronze.pts.map(p=>p[2])),max(...parts.bronze.pts.map(p=>p[2])))
if(!depths.length || min(...depths)<1.206 || max(...depths)>1.211)throw Error('Check plaque fit')
let ring=pts.slice(15*129,16*129)
for(let axis of [0,2]){
 let coord=ring.map(p=>p[axis])
 console.log('diameter at chest height along',axis===0?'x':'z',max(...coord)-min(...coord))
}
console.log('height, mean diameter',ring[0][1],ring.slice(0,128).reduce((sum,p)=>sum+hypot(p[0],p[2]),0)/64)
