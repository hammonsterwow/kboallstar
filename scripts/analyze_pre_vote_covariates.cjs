// Run from repository root: node scripts/analyze_pre_vote_covariates.cjs
const fs=require('node:fs');
const paths={
  "panel": "data/processed/kbo_2009_2026_team_year_panel.csv",
  "crowd": "data/processed/attendance_prior_season_as_vote_covariate_2009_2026.csv",
  "win": "data/raw/win_pct_at_vote_start_2009_2026.csv",
  "metrics": "data/processed/kbo_2014_2026_fan_vs_weighted_metrics.csv"
};
function analyze(input){
 const parse=s=>s.trim().split(/\r?\n/).slice(1).map(l=>l.split(","));
 const canon=t=>({SSG:"SK",KIWOOM:"HEROES",NEXEN:"HEROES"}[t]||t);
 const key=(y,t)=>`${y}/${canon(t)}`;
 const map=(rows,fy,ft)=>{const m=new Map();for(const r of rows){const k=key(r[fy],r[ft]);if(m.has(k))throw Error("duplicate "+k);m.set(k,r)}return m};
 const w=map(parse(input.win),0,1), c=map(parse(input.crowd),0,1);
 const p=parse(input.panel);const actual=map(p.filter(r=>r[1]==="actual"),0,2),fan=map(p.filter(r=>r[1]==="fan_only_counterfactual"),0,2);
 if(w.size!==170||c.size!==170||actual.size!==170||fan.size!==109)throw Error("counts");
 const group=r=>`${r.year}/${r.league}`, mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
 const groups=a=>[...new Set(a.map(group))].map(k=>a.filter(r=>group(r)===k));
 const std=(a,k)=>{const m=mean(a.map(r=>r[k])), sd=Math.sqrt(mean(a.map(r=>(r[k]-m)**2)));if(!sd)throw Error("zero sd");return a.map(r=>(r[k]-m)/sd)};
 const rows=[...w].map(([k,v])=>{const t=canon(v[1]),y=+v[0],ar=actual.get(k),fr=fan.get(k),cr=c.get(k);if(!ar||!cr)throw Error("join "+k);const cv=cr[5].trim();const crowd=cv&&Number.isFinite(+cv)?+cv:null;return {year:y,team:t,team_at_year:v[1],league:["SK","DOOSAN","LOTTE","SAMSUNG","KT"].includes(t)?"east_dream":"west_nanum",vote_start:v[2],standings_date:v[3],win:+v[10],official_win:+v[9],rank:+v[4],crowd,logcrowd:crowd===null?null:Math.log1p(crowd),actual:+ar[3],fan:fr?+fr[3]:null,delta:fr?+ar[3]-+fr[3]:null,source:ar[4],win_source:v[12],crowd_source:cr[10]};});
 const paired=rows.filter(r=>r.fan!==null);for(const g of groups(paired)){const slots=g[0].year===2014?11:12;if(g.reduce((s,r)=>s+r.actual,0)!==slots||g.reduce((s,r)=>s+r.fan,0)!==slots)throw Error("slots")}
 const complete=paired.filter(r=>r.crowd!==null);if(complete.length!==108)throw Error("complete "+complete.length);
 // Within-group standardization, performed afresh for each specification.
 function prepare(a,winKey="win"){return groups(a).flatMap(g=>{const x=std(g,winKey),z=std(g,"logcrowd");return g.map((r,i)=>({...r,x:x[i],z:z[i]}))})}
 function inverse(A){const n=A.length,B=A.map((r,i)=>[...r,...Array.from({length:n},(_,j)=>+(i===j))]);for(let i=0;i<n;i++){let k=i;for(let j=i+1;j<n;j++)if(Math.abs(B[j][i])>Math.abs(B[k][i]))k=j;[B[k],B[i]]=[B[i],B[k]];const d=B[i][i];if(Math.abs(d)<1e-12)throw Error("singular");B[i]=B[i].map(x=>x/d);for(let j=0;j<n;j++)if(i!==j){const f=B[j][i];B[j]=B[j].map((v,k)=>v-f*B[i][k])}}return B.map(r=>r.slice(n))}
 const mv=(A,b)=>A.map(r=>r.reduce((s,x,i)=>s+x*b[i],0));
 function ols(a,winKey="win",outcome="delta"){const q=prepare(a,winKey),gg=groups(q);const d=gg.flatMap(g=>{const my=mean(g.map(r=>r[outcome]));return g.map(r=>({...r,y:r[outcome]-my}))});let A=[[0,0],[0,0]],b=[0,0];for(const r of d){const x=[r.x,r.z];for(let i=0;i<2;i++){b[i]+=x[i]*r.y;for(let j=0;j<2;j++)A[i][j]+=x[i]*x[j]}}const I=inverse(A), beta=mv(I,b);const years=[...new Set(d.map(r=>r.year))],scores=years.map(y=>{let s=[0,0];for(const r of d.filter(r=>r.year===y)){const e=r.y-beta[0]*r.x-beta[1]*r.z;s[0]+=r.x*e;s[1]+=r.z*e}return mv(I,s)});const n=d.length,G=years.length,k=gg.length+2,adj=G/(G-1)*(n-1)/(n-k),se=[0,1].map(i=>Math.sqrt(adj*scores.reduce((s,v)=>s+v[i]**2,0)));const sse=d.reduce((s,r)=>s+(r.y-beta[0]*r.x-beta[1]*r.z)**2,0),sst=d.reduce((s,r)=>s+r.y**2,0);return {n,years:G,groups:gg.length,beta,se,r2:1-sse/sst}}
 const main=ols(complete), specs={main,exclude2022:ols(complete.filter(r=>r.year!==2022)),exclude2015dream:ols(complete.filter(r=>!(r.year===2015&&r.league==="east_dream"))),rank:ols(complete.map(r=>({...r,better_rank:-r.rank})),"better_rank"),official_win:ols(complete,"official_win")};
 const loo=[...new Set(complete.map(r=>r.year))].map(y=>({excluded:y,...ols(complete.filter(r=>r.year!==y))}));
 // Conditional multinomial quasi-likelihood on complete groups, leave-one-season-out predictions.
 const pg=groups(paired).filter(g=>g.every(r=>r.crowd!==null));const pp=prepare(pg.flat());
 function probs(g,b){const v=g.map(r=>b[0]*r.x+b[1]*r.z),mx=Math.max(...v),e=v.map(x=>Math.exp(x-mx)),s=e.reduce((a,b)=>a+b,0);return e.map(x=>x/s)}
 function fit(a){let b=[0,0];for(let iter=0;iter<100;iter++){let H=[[0,0],[0,0]],grad=[0,0];for(const g of groups(a)){const p=probs(g,b),S=g.reduce((s,r)=>s+r.fan,0),mu=[0,1].map(i=>g.reduce((s,r,j)=>s+p[j]*[r.x,r.z][i],0));for(let j=0;j<g.length;j++){const x=[g[j].x,g[j].z];for(let i=0;i<2;i++){grad[i]+=(g[j].fan-S*p[j])*x[i];for(let k=0;k<2;k++)H[i][k]+=S*p[j]*(x[i]-mu[i])*(x[k]-mu[k])}}}const step=mv(inverse(H),grad);b=b.map((v,i)=>v+step[i]);if(Math.max(...step.map(Math.abs))<1e-10)return b}throw Error("nonconvergence")}
 const pred=[];for(const y of [...new Set(pp.map(r=>r.year))]){const b=fit(pp.filter(r=>r.year!==y));for(const g of groups(pp.filter(r=>r.year===y))){const p=probs(g,b),S=g.reduce((s,r)=>s+r.fan,0);g.forEach((r,i)=>{const e=S*p[i];pred.push({year:r.year,team:r.team,league:r.league,expected:e,fan:r.fan,actual:r.actual,fan_residual:r.fan-e,actual_residual:r.actual-e,delta:r.delta,train_beta_win:b[0],train_beta_crowd:b[1]})})}}
 const predSummary={n:pred.length,betaAll:fit(pp),fanMAE:mean(pred.map(r=>Math.abs(r.fan_residual))),actualMAE:mean(pred.map(r=>Math.abs(r.actual_residual))),fanRMSE:Math.sqrt(mean(pred.map(r=>r.fan_residual**2))),actualRMSE:Math.sqrt(mean(pred.map(r=>r.actual_residual**2))),uniformMAE:mean(pp.map(r=>Math.abs(r.fan-(r.year===2014?11:12)/pp.filter(v=>group(v)===group(r)).length)))};
 const metrics=parse(input.metrics),annual=[...new Set(metrics.map(r=>r[0]))].map(y=>{const f=metrics.find(r=>r[0]===y&&r[1]==="fan_100_counterfactual"),a=metrics.find(r=>r[0]===y&&r[1]==="actual_fan_70_player_30");return {year:+y,fan_breadth:+f[5],actual_breadth:+a[5],delta_breadth:+a[5]-+f[5],fan_hhi:+f[8],actual_hhi:+a[8],delta_hhi:+a[8]-+f[8],changed:+a[9]}});
 const summary={rows:rows.length,paired:paired.length,complete:complete.length,missing:rows.filter(r=>r.crowd===null).map(r=>[r.year,r.team]),specs,levelModels:{fan:ols(complete,"win","fan"),actual:ols(complete,"win","actual")},loo,predSummary,annual,meanBreadth:[mean(annual.map(r=>r.fan_breadth)),mean(annual.map(r=>r.actual_breadth))],meanHHI:[mean(annual.map(r=>r.fan_hhi)),mean(annual.map(r=>r.actual_hhi))],changed:annual.reduce((s,r)=>s+r.changed,0)};
 const prepared=prepare(complete);const pm=new Map(prepared.map(r=>[key(r.year,r.team),r]));const panel=rows.map(r=>({...r,z_win:pm.get(key(r.year,r.team))?.x??null,z_crowd:pm.get(key(r.year,r.team))?.z??null}));
 const csv=a=>{const ks=Object.keys(a[0]);return ks.join(",")+"\n"+a.map(r=>ks.map(k=>r[k]===null||r[k]===undefined?"":String(r[k])).join(",")).join("\n")+"\n"};
 return {summary,panel:csv(panel),pred:csv(pred),annual:csv(annual)};
}
const input=Object.fromEntries(Object.entries(paths).map(([k,p])=>[k,fs.readFileSync(p,'utf8')]));
const out=analyze(input);
for(const [p,v] of Object.entries({'data/processed/kbo_pre_vote_covariate_panel_2009_2026.csv':out.panel,'data/processed/kbo_pre_vote_expected_seats_loyo.csv':out.pred,'data/processed/kbo_pre_vote_annual_paired_metrics.csv':out.annual,'data/processed/kbo_pre_vote_covariate_results.json':JSON.stringify(out.summary,null,2)+'\n'}))fs.writeFileSync(p,v);
console.log(JSON.stringify(out.summary,null,2));
