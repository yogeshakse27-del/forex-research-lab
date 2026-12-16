const PAIRS = ["EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCAD", "USDCHF", "NZDUSD", "EURJPY"];
const NAMES = {EURUSD:"Euro / US dollar",GBPUSD:"Pound / US dollar",USDJPY:"US dollar / Japanese yen",AUDUSD:"Australian dollar / US dollar",USDCAD:"US dollar / Canadian dollar",USDCHF:"US dollar / Swiss franc",NZDUSD:"New Zealand dollar / US dollar",EURJPY:"Euro / Japanese yen"};
const $ = id => document.getElementById(id);
const state = {pair:"EURUSD", data:null, dataByPair:{}, backtest:null, ledger:[], tab:"overview", busy:false};

async function api(url, options={}) {
  const res = await fetch(url, {cache:"no-store", ...options, headers:{"Content-Type":"application/json", ...(options.headers||{})}});
  const value = await res.json().catch(()=>({error:"The local app returned an unreadable response."}));
  if (!res.ok) throw new Error(value.error || `Request failed (${res.status})`);
  return value;
}
function body(value){return {method:"POST",body:JSON.stringify(value)}}
function esc(value){return String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]))}
function moneyPrice(value,pair=state.pair){return Number(value).toFixed(pair.endsWith("JPY")?3:5)}
function pipDigits(pair=state.pair){return pair.endsWith("JPY")?3:5}
function toast(message,error=false){const el=$("toast");el.textContent=message;el.className=`toast show${error?" error":""}`;clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.className="toast",3600)}
function setBusy(value){state.busy=value;$("refreshBtn").disabled=value;$("runBacktest").disabled=value;$("refreshBtn").textContent=value?"Working…":"↻ Refresh history"}

function setTab(tab){state.tab=tab;document.querySelectorAll(".nav").forEach(b=>b.classList.toggle("active",b.dataset.tab===tab));document.querySelectorAll(".view").forEach(v=>v.classList.toggle("active",v.id===`view-${tab}`));if(tab==="paper")renderPaperContext();window.scrollTo({top:0,behavior:"smooth"})}
document.querySelectorAll(".nav").forEach(b=>b.addEventListener("click",()=>setTab(b.dataset.tab)));
document.querySelectorAll("[data-goto]").forEach(b=>b.addEventListener("click",()=>setTab(b.dataset.goto)));

function pairName(pair){return NAMES[pair]||`${pair.slice(0,3)} / ${pair.slice(3)}`}
function resetBacktest(message="Run a historical experiment to see results."){
  state.backtest=null;$("resultName").textContent="No experiment yet";$("resultStatus").textContent="READY";$("metricGrid").innerHTML=`<div class="metric-placeholder">${esc(message)}</div>`;$("equityChart").innerHTML='<div class="chart-empty small">Results will appear here.</div>';$("tradeCount").textContent="0 TRADES";$("tradeRows").innerHTML='<tr><td colspan="9" class="empty-row">Run an experiment to populate this log.</td></tr>';
}
function updatePairControls(){
  $("pairSelect").innerHTML=PAIRS.map(p=>`<option value="${p}">${p.slice(0,3)}/${p.slice(3)} · ${pairName(p)}</option>`).join("");
  $("pairSelect").value=state.pair;
}
async function selectPair(pair){
  const changed=pair!==state.pair;state.pair=pair;if(changed&&state.spreads?.[pair]!==undefined)$("spreadInput").value=state.spreads[pair];updatePairControls();$("chartTitle").textContent=`${pair.slice(0,3)}/${pair.slice(3)}`;$("resultPair").textContent=pair;$("qualityPair").textContent=pair;
  if(changed)resetBacktest("Pair changed. Run a new experiment for the selected pair.");
  if(state.dataByPair[pair]){state.data=state.dataByPair[pair];renderAll();return}
  state.data=null;$("latestClose").textContent="—";$("latestDate").textContent="Loading bars";$("dailyMove").textContent="—";$("barCount").textContent="—";$("chartRange").textContent="Loading history…";$("sourcePill").textContent="Loading data…";
  $("priceChart").innerHTML='<div class="chart-empty">Loading historical daily bars…</div>';
  try{const ds=await api(`/api/bars?pair=${encodeURIComponent(pair)}`);state.data=ds;state.dataByPair[pair]=ds;renderAll();}
  catch(e){$("priceChart").innerHTML=`<div class="chart-empty">${esc(e.message)}<br>Import a CSV to continue.</div>`;toast(e.message,true)}
}
$("pairSelect").addEventListener("change",e=>selectPair(e.target.value));
$("rangeSelect").addEventListener("change",renderPriceChart);

function renderSource(){const ds=state.data;if(!ds)return;const pill=$("sourcePill"),q=$("qualitySource");pill.textContent=ds.source;q.textContent=ds.source;const synthetic=!!ds.synthetic;pill.classList.toggle("synthetic",synthetic);q.classList.toggle("synthetic",synthetic);}
function renderOverview(){
  const ds=state.data;if(!ds)return;const bars=ds.bars||[],last=bars.at(-1),prev=bars.at(-2);renderSource();
  $("latestClose").textContent=last?moneyPrice(last.close):"—";$("latestDate").textContent=last?`${last.date} · ${state.pair}`:"No bars loaded";
  if(last&&prev){const pct=(last.close/prev.close-1)*100,el=$("dailyMove");el.textContent=`${pct>=0?"+":""}${pct.toFixed(2)}%`;el.className=`stat-value ${pct>=0?"up":"down"}`;}else $("dailyMove").textContent="—";
  $("barCount").textContent=bars.length.toLocaleString();$("pipSize").textContent=state.pair.endsWith("JPY")?"0.01":"0.0001";
  $("chartRange").textContent=bars.length?`${bars[0].date} — ${last.date} · ${bars.length.toLocaleString()} bars`:"No data";
  renderPriceChart();renderPairList();renderQuality();renderPaperContext();
}
function renderPriceChart(){
  if(!state.data?.bars?.length)return;const all=state.data.bars,choice=$("rangeSelect").value,n=choice==="all"?all.length:Math.min(Number(choice),all.length),bars=all.slice(-n);
  const W=1000,H=335,L=54,R=16,T=15,B=30,pw=W-L-R,ph=H-T-B;let lo=Math.min(...bars.map(b=>b.low)),hi=Math.max(...bars.map(b=>b.high));if(hi===lo){hi+=.001;lo-=.001}const pad=(hi-lo)*.06;hi+=pad;lo-=pad;
  const y=v=>T+(hi-v)/(hi-lo)*ph,x=i=>L+(i+.5)*pw/bars.length,cw=Math.max(.7,Math.min(7,pw/bars.length*.62));let grid="",candles="";
  for(let j=0;j<=4;j++){const v=hi-(hi-lo)*j/4,yy=T+ph*j/4;grid+=`<line x1="${L}" y1="${yy}" x2="${W-R}" y2="${yy}" stroke="#26343e" stroke-width="1"/><text x="${L-7}" y="${yy+3}" text-anchor="end" fill="#82929f" font-size="10" font-family="DM Mono, monospace">${v.toFixed(pipDigits())}</text>`}
  bars.forEach((b,i)=>{const up=b.close>=b.open,col=up?"#5ee0aa":"#fa8278",cx=x(i),top=y(Math.max(b.open,b.close)),bottom=y(Math.min(b.open,b.close)),bh=Math.max(1,bottom-top);candles+=`<g><title>${esc(b.date)} · O ${moneyPrice(b.open)} H ${moneyPrice(b.high)} L ${moneyPrice(b.low)} C ${moneyPrice(b.close)}</title><line x1="${cx}" y1="${y(b.high)}" x2="${cx}" y2="${y(b.low)}" stroke="${col}" stroke-width="1"/><rect x="${cx-cw/2}" y="${top}" width="${cw}" height="${bh}" fill="${col}" rx=".5"/></g>`});
  const labels=[0,Math.floor((bars.length-1)/2),bars.length-1].filter((v,i,a)=>a.indexOf(v)===i);const dates=labels.map(i=>`<text x="${x(i)}" y="${H-8}" text-anchor="middle" fill="#82929f" font-size="10" font-family="DM Mono, monospace">${bars[i].date.slice(0,7)}</text>`).join("");
  $("priceChart").innerHTML=`<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Daily candlestick chart for ${state.pair}">${grid}${candles}${dates}</svg>`;
}
function renderPairList(){
  $("pairList").innerHTML=PAIRS.map(p=>{const d=state.dataByPair[p],b=d?.bars||[],last=b.at(-1),prev=b.at(-2),pct=last&&prev?(last.close/prev.close-1)*100:null;return `<button class="pair-row ${p===state.pair?"selected":""}" data-pair="${p}"><span><span class="pair-code">${p.slice(0,3)}/${p.slice(3)}</span><span class="pair-name">${pairName(p)}</span></span><span class="pair-price">${last?moneyPrice(last.close,p):"Load history"}</span><span class="pair-change ${pct===null?"":pct>=0?"up":"down"}">${pct===null?(d?.synthetic?"DEMO":"—"): `${pct>=0?"+":""}${pct.toFixed(2)}%`}</span></button>`}).join("");
  document.querySelectorAll(".pair-row").forEach(b=>b.addEventListener("click",()=>selectPair(b.dataset.pair)));
}
function renderQuality(){
  const ds=state.data;if(!ds)return;const q=ds.quality||{},gaps=q.gaps||[];const stats=[["Bars kept",q.rows_kept??ds.bars.length],["Duplicates removed",q.duplicates_removed??0],["Invalid rows skipped",q.invalid_rows_skipped??0],["Long gaps flagged",q.long_gaps_flagged??0]];
  $("qualityStats").innerHTML=stats.map(([k,v])=>`<div class="quality-stat"><b>${Number(v).toLocaleString()}</b><span>${k}</span></div>`).join("");
  const note=ds.synthetic?"Offline fallback is synthetic demo data, not historical market data. Refresh history or import a real historical CSV before interpreting any experiment.":`Source: ${esc(ds.source)}. Missing dates remain missing; weekend and market-holiday gaps are not interpolated.`;
  $("qualityNote").textContent=note;$("qualityNote").classList.toggle("warn",ds.synthetic);
  $("gapRows").innerHTML=gaps.length?gaps.map(g=>`<tr><td>${esc(g.from)}</td><td>${esc(g.to)}</td><td>${g.calendar_days}</td><td>Review source around this interval</td></tr>`).join(""):'<tr><td colspan="4" class="empty-row">No gaps longer than seven calendar days were flagged.</td></tr>';
}

$("strategySelect").addEventListener("change",e=>{document.querySelectorAll("[id^=param-]").forEach(el=>el.classList.toggle("hidden",el.id!==`param-${e.target.value}`))});
function strategyParams(){const s=$("strategySelect").value;if(s==="ema_cross")return {fast:Number($("fastParam").value),slow:Number($("slowParam").value)};if(s==="rsi_reversion")return {period:Number($("rsiPeriod").value),lower:Number($("rsiLower").value),upper:Number($("rsiUpper").value),exit:Number($("rsiExit").value)};return {entry:Number($("donEntry").value),exit:Number($("donExit").value)}}
$("runBacktest").addEventListener("click",async()=>{
  if(!state.data){toast("Load historical bars first.",true);return}setBusy(true);$("resultStatus").textContent="RUNNING";
  try{state.backtest=await api("/api/backtest",body({pair:state.pair,strategy:$("strategySelect").value,parameters:strategyParams(),spread_pips:Number($("spreadInput").value),slippage_pips:Number($("slippageInput").value)}));renderBacktest();toast("Historical experiment finished.")}
  catch(e){$("resultStatus").textContent="REVIEW INPUTS";toast(e.message,true)}finally{setBusy(false)}
});
function renderBacktest(){
  const r=state.backtest;if(!r)return;const m=r.metrics;$("resultName").textContent=r.strategy_label;$("resultStatus").textContent="HISTORICAL";
  const cells=[["NET PIPS",m.net_pips,"pips"],["WIN RATE",m.win_rate_pct,"%"],["PROFIT FACTOR",m.profit_factor??"—",""],["MAX DRAWDOWN",m.max_drawdown_pips,"pips"],["CLOSED TRADES",m.trade_count,""],["AVG / TRADE",m.average_trade_pips,"pips"],["AVG HOLD",m.average_hold_days,"days"],["TOTAL COSTS",m.total_cost_pips,"pips"]];
  $("metricGrid").innerHTML=cells.map(([label,val,unit])=>{const n=Number(val),cl=Number.isFinite(n)&&label!=="CLOSED TRADES"&&label!=="AVG HOLD"&&label!=="TOTAL COSTS"?(n>0?"positive":n<0?"negative":""):"";return `<div class="metric"><div class="metric-label">${label}</div><div class="metric-value ${cl}">${typeof val==="number"?val.toLocaleString(undefined,{maximumFractionDigits:2}):val}<small>${unit?` ${unit}`:""}</small></div></div>`}).join("");
  $("assumptions").textContent=`${r.date_from} to ${r.date_to} · ${r.bars_tested.toLocaleString()} daily bars · ${r.assumptions.spread_pips} pip spread + ${r.assumptions.slippage_pips_per_side} pip slippage per side = ${r.assumptions.total_cost_per_round_trip_pips} pips estimated per round trip. ${r.assumptions.fill_rule} Data: ${r.data_source}${r.synthetic_data?" (synthetic demo, not historical)":""}. ${r.notice}`;
  renderEquity(r.equity_curve);$("tradeCount").textContent=`${m.trade_count} TRADES`;const rows=[...r.trades].reverse().slice(0,80);
  $("tradeRows").innerHTML=rows.length?rows.map(t=>`<tr><td class="${t.side==="long"?"up":"down"}">${t.side.toUpperCase()}</td><td>${esc(t.entry_date)}</td><td>${esc(t.exit_date)}${t.closed_at_sample_end?" *":""}</td><td>${moneyPrice(t.entry)}</td><td>${moneyPrice(t.exit)}</td><td>${signed(t.gross_pips)}</td><td>${t.cost_pips.toFixed(2)}</td><td class="${t.net_pips>=0?"up":"down"}">${signed(t.net_pips)}</td><td>${t.hold_days}d</td></tr>`).join(""):'<tr><td colspan="9" class="empty-row">No completed trades under these rules and costs.</td></tr>';
}
function signed(n){return `${n>0?"+":""}${Number(n).toFixed(2)}`}
function renderEquity(curve){if(!curve?.length){$("equityChart").innerHTML='<div class="chart-empty small">No closed trades to chart.</div>';return}const W=1000,H=165,L=40,R=10,T=12,B=23,vals=curve.map(x=>x.equity_pips),lo=Math.min(0,...vals),hi=Math.max(0,...vals);if(hi===lo){$("equityChart").innerHTML='<div class="chart-empty small">Equity remained at zero after costs.</div>';return}const pad=(hi-lo)*.12,y=v=>T+(hi+pad-v)/(hi-lo+pad*2)*(H-T-B),x=i=>L+i*(W-L-R)/Math.max(1,curve.length-1),path=curve.map((t,i)=>`${i?"L":"M"}${x(i)},${y(t.equity_pips)}`).join(" "),zero=y(0);$("equityChart").innerHTML=`<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Backtest cumulative net pips"><line x1="${L}" y1="${zero}" x2="${W-R}" y2="${zero}" stroke="#34434d" stroke-dasharray="4 5"/><path d="${path}" fill="none" stroke="#5ee0aa" stroke-width="2" vector-effect="non-scaling-stroke"/><text x="${L}" y="${H-4}" fill="#82929f" font-size="10">${esc(curve[0].date)}</text><text x="${W-R}" y="${H-4}" text-anchor="end" fill="#82929f" font-size="10">${esc(curve.at(-1).date)}</text></svg>`}

function costSettings(){return {spread_pips:Number($("spreadInput").value)||0,slippage_pips:Number($("slippageInput").value)||0}}
function renderPaperContext(){const ds=state.data;if(!ds?.bars?.length)return;const b=ds.bars.at(-1);$("paperPairTitle").textContent=`${state.pair} · latest historical close`;$("paperPrice").textContent=moneyPrice(b.close);$("paperDate").textContent=`${b.date} · ${ds.source}`;const c=costSettings();$("paperCostText").textContent=`Paper fills assume ${c.spread_pips} pip spread and ${c.slippage_pips} pip slippage per side.`}
$("spreadInput").addEventListener("input",renderPaperContext);$("slippageInput").addEventListener("input",renderPaperContext);
async function paperOpen(side){try{const c=costSettings();const r=await api("/api/paper/open",body({pair:state.pair,side,...c}));state.ledger=r.trades;renderLedger();toast(`Recorded a simulated ${side} at the latest historical close.`)}catch(e){toast(e.message,true)}}
$("paperLong").addEventListener("click",()=>paperOpen("long"));$("paperShort").addEventListener("click",()=>paperOpen("short"));
async function paperClose(id){try{const r=await api("/api/paper/close",body({id}));state.ledger=r.trades;renderLedger();toast("Paper record closed at the latest historical close.")}catch(e){toast(e.message,true)}}
async function loadLedger(){try{const r=await api("/api/paper");state.ledger=r.trades||[];renderLedger()}catch(e){toast(e.message,true)}}
function renderLedger(){const rows=state.ledger||[],closed=rows.filter(t=>t.status==="closed"),open=rows.filter(t=>t.status==="open"),total=closed.reduce((s,t)=>s+(t.net_pips||0),0),wins=closed.filter(t=>t.net_pips>0).length;
  $("ledgerStats").innerHTML=[["Closed",closed.length],["Open",open.length],["Net pips",signed(total)],["Win rate",closed.length?`${(wins/closed.length*100).toFixed(1)}%`:"—"],["Quote P&L",closed.reduce((s,t)=>s+(t.quote_pnl||0),0).toFixed(2)],["Unit size","10,000"]].map(([a,b])=>`<div class="ledger-stat"><b>${b}</b><span>${a}</span></div>`).join("");
  $("ledgerRows").innerHTML=rows.length?[...rows].map(t=>`<tr><td>${t.pair}</td><td class="${t.side==="long"?"up":"down"}">${t.side.toUpperCase()}</td><td>${esc(t.entry_date)}</td><td>${t.exit_date?esc(t.exit_date):"—"}</td><td>${moneyPrice(t.entry_fill,t.pair)}</td><td>${t.exit_fill?moneyPrice(t.exit_fill,t.pair):"—"}</td><td class="${(t.net_pips||0)>=0?"up":"down"}">${t.net_pips===null?"—":signed(t.net_pips)}</td><td>${t.quote_pnl===null?"—":t.quote_pnl.toFixed(2)}</td><td>${t.status.toUpperCase()}</td><td>${t.status==="open"?`<button class="close-paper" data-close="${esc(t.id)}">Close at latest bar</button>`:""}</td></tr>`).join(""):'<tr><td colspan="10" class="empty-row">No paper records yet. Record a simulated entry from the current pair.</td></tr>';
  document.querySelectorAll("[data-close]").forEach(b=>b.addEventListener("click",()=>paperClose(b.dataset.close)));
}

async function importFile(file){if(!file)return;try{const csv=await file.text();setBusy(true);const ds=await api("/api/import",body({pair:state.pair,csv}));state.data=ds;state.dataByPair[state.pair]=ds;renderAll();setTab("data");toast(`Imported ${ds.quality.rows_kept} cleaned bars from CSV.`)}catch(e){toast(e.message,true)}finally{setBusy(false);$("csvFile").value=""}}
$("importBtn").addEventListener("click",()=>$("csvFile").click());$("importBtn2").addEventListener("click",()=>$("csvFile").click());$("csvFile").addEventListener("change",e=>importFile(e.target.files[0]));
$("refreshBtn").addEventListener("click",async()=>{setBusy(true);try{const ds=await api("/api/refresh",body({pair:state.pair}));state.data=ds;state.dataByPair[state.pair]=ds;renderAll();toast(`Loaded ${ds.bars.length} historical daily bars.`)}catch(e){toast(e.message,true)}finally{setBusy(false)}});
function renderAll(){renderOverview();if(state.backtest){state.backtest=null;$("resultName").textContent="No experiment yet";$("resultStatus").textContent="READY";$("metricGrid").innerHTML='<div class="metric-placeholder">Pair or data changed. Run the experiment again for this dataset.</div>';$("equityChart").innerHTML='<div class="chart-empty small">Run a new experiment for this dataset.</div>';$("tradeCount").textContent="0 TRADES";$("tradeRows").innerHTML='<tr><td colspan="9" class="empty-row">Run an experiment for this data.</td></tr>'}$("resultPair").textContent=state.pair;loadLedger()}
async function init(){updatePairControls();try{const s=await api("/api/pairs");state.spreads=s.illustrative_spreads_pips||{};$("spreadInput").value=state.spreads[state.pair]??1.2;await selectPair(state.pair);await loadLedger()}catch(e){toast(e.message,true);$("priceChart").innerHTML=`<div class="chart-empty">${esc(e.message)}</div>`}}
init();

