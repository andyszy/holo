import fs from 'node:fs'
const instances=Function(fs.readFileSync('trunk.js','utf8').split('// Wood')[0]+'return instances')()
const calls=[]
for(let id of ['trunk','leaves'])calls.push({hook:'mesh.fromRecipe',language:'js',sourceFile:id+'.js',id})
function mat(id,nodes,out){calls.push({hook:'material.define',id,graph:{nodes,out}})}
const op=(op,args,params)=>({op,in:args,...params}),mul=(a,b)=>op('multiply',{a,b}),add=(a,b)=>op('add',{a,b})
const noise=(p,scale,seed)=>op('noise',{p},{scale,seed})
const split=(x,component)=>op('split',{x},{component})
const smooth=(x,edge0,edge1)=>op('smoothstep',{x,edge0,edge1})
mat('rind',{
 p:op('position'),uv:op('uv'),u:split('uv','x'),v:split('uv','y'),
 normal:op('normal'),up:split('normal','y'),top:smooth('up',-.21,.63),
 warp:noise('p',2.4,21),jitter:mul('warp',1.24),raw:mul('u',26),across:add('raw','jitter'),along:mul('v',2.95),grain:op('combine',{x:'across',y:'along',z:.3}),
 crack:noise('grain',1,4),fine:noise('grain',3.6,9),weather:op('mix',{a:'crack',b:'fine',t:.33}),coarse:mul('crack',.009),detail:mul('fine',.004),heightmap:add('coarse','detail'),
 wood:op('colorRamp',{t:'weather'},{stops:[{at:.21,color:[.155,.107,.072]},{at:.38,color:[.269,.197,.135]},{at:.84,color:[.383,.314,.245]}]}),
 patch:noise('p',1.35,12),moss:smooth('patch',.29,.71),coverage:mul('moss','top'),
 col:op('mix',{a:'wood',b:[.169,.234,.097],t:'coverage'})
},{baseColor:'col',roughness:.93,bump:'heightmap'})
mat('bronze',{}, {baseColor:[.52,.27,.081],roughness:.38,metalness:.71})
mat('patina',{}, {baseColor:[.078,.055,.029],roughness:.5,metalness:.55})
mat('frond',{v:op('vertexColor'),w:op('wind'),t:op('time'),p:op('worldPosition'),h:op('heightFraction'),n:noise('p',.46,3),elevation:split('p','y'),sun:smooth('elevation',17,26),tone:op('mix',{a:'h',b:'n',t:.43}),light:op('mix',{a:'tone',b:'sun',t:.21}),hue:smooth('light',.27,.84),green:op('mix',{a:[.008,.089,.037],b:[.408,.587,.072],t:'hue'}),col:mul('green','v'),phase:op('dot',{a:'p',b:[.61,.36,.71]}),wave:op('sin',{x:'angle'}),motion:mul('wave',.027),local:op('position'),radius:op('length',{x:'local'}),flex:op('smoothstep',{x:'radius',edge0:0,edge1:1.65}),reach:mul('motion','flex'),offset:mul('w','reach'),angle:add('phase','t')},{baseColor:'col',roughness:.77,translucency:.89,doubleSided:true,displacement:'offset',displacementLimit:.19})
function place(name,mesh,materials,extra){calls.push({hook:'object.place',name,mesh,materials,position:[8,4.738,37],handle:'monkeypod',...extra})}
place('The founding monkeypod','trunk',{bark:'rind',bronze:'bronze',patina:'patina'},{plaque:{text:'Holo · founded 12/14/2026 by Andy Szybalski',position:[0,1.5,1.244],rotation:[0,0,0],width:.79,height:.34,color:[1,.76,.36],relief:'raised'}})
place('Monkeypod crown','leaves',{leaf:'frond'},{instances})
fs.writeFileSync('plan.json',JSON.stringify({calls},(k,v)=>typeof v==='number'?+v.toFixed(5):v,2))
