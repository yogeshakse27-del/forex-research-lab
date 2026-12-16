let PAIRS = ["EURUSD", "GBPUSD", "AUDUSD", "NZDUSD", "USDJPY", "USDCAD", "USDCHF", "EURGBP", "EURJPY", "EURCHF", "EURCAD", "EURAUD", "EURNZD", "GBPJPY", "GBPCHF", "GBPCAD", "GBPAUD", "GBPNZD", "AUDJPY", "AUDCHF", "AUDCAD", "AUDNZD", "CADJPY", "CADCHF", "CHFJPY", "NZDJPY", "NZDCHF", "NZDCAD"];
let CURRENCY_NAMES = {USD:"US dollar",EUR:"Euro",GBP:"Pound sterling",JPY:"Japanese yen",CHF:"Swiss franc",CAD:"Canadian dollar",AUD:"Australian dollar",NZD:"New Zealand dollar"};
let CORE_PAIRS = ["EURUSD", "GBPUSD", "AUDUSD", "NZDUSD", "USDJPY", "USDCAD", "USDCHF", "EURJPY"];
const $ = id => document.getElementById(id);
const state = {pair:"EURUSD", data:null, dataByPair:{}, backtest:null, ledger:[], board:null, tab:"board", busy:false, replayIndex:0, replayPair:null, replayTimer:null, spreads:{}};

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
function pipSize(pair=state.pair){return pair.endsWith("JPY")?0.01:0.0001}
function toast(message,error=false){const el=$("toast");el.textContent=message;el.className=`toast show${error?" error":""}`;clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.className="toast",3600)}
function setBusy(value){state.busy=value;$("refreshBtn").disabled=value;$("runBacktest").disabled=value;$("refreshBtn").textContent=value?"Working…":"↻ Refresh history"}

function setTab(tab){state.tab=tab;document.querySelectorAll(".nav").forEach(b=>b.classList.toggle("active",b.dataset.tab===tab));document.querySelectorAll(".view").forEach(v=>v.classList.toggle("active",v.id===`view-${tab}`));if(tab==="paper")renderPaperContext();window.scrollTo({top:0,behavior:"smooth"})}
document.querySelectorAll(".nav").forEach(b=>b.addEventListener("click",()=>setTab(b.dataset.tab)));
document.querySelectorAll("[data-goto]").forEach(b=>b.addEventListener("click",()=>setTab(b.dataset.goto)));

function pairName(pair){return `${CURRENCY_NAMES[pair.slice(0,3)]||pair.slice(0,3)} / ${CURRENCY_NAMES[pair.slice(3)]||pair.slice(3)}`}
function resetBacktest(message="Run a historical experiment to see results."){
  state.backtest=null;$("resultName").textContent="No experiment yet";$("resultStatus").textContent="READY";$("metricGrid").innerHTML=`<div class="metric-placeholder">${esc(message)}</div>`;$("equityChart").innerHTML='<div class="chart-empty small">Results will appear here.</div>';$("tradeCount").textContent="0 TRADES";$("tradeRows").innerHTML='<tr><td colspan="9" class="empty-row">Run an experiment to populate this log.</td></tr>';$("compareRows").innerHTML='<tr><td colspan="7" class="empty-row">Run a comparison for this pair.</td></tr>';
}
function updatePairControls(){
  $("pairSelect").innerHTML=PAIRS.map(p=>`<option value="${p}">${p.slice(0,3)}/${p.slice(3)} · ${pairName(p)}</option>`).join("");
  $("pairSelect").value=state.pair;
}
async function selectPair(pair){
  const changed=pair!==state.pair;if(changed)stopReplay();state.pair=pair;if(changed&&state.spreads?.[pair]!==undefined)$("spreadInput").value=state.spreads[pair];updatePairControls();$("chartTitle").textContent=`${pair.slice(0,3)}/${pair.slice(3)}`;$("resultPair").textContent=pair;$("qualityPair").textContent=pair;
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
  const note=ds.note||{};$("noteTitle").textContent=note.name||pairName(state.pair);$("pairConvention").textContent=note.convention||"A pair’s first currency is the base; the second is the quote.";$("pairDrivers").textContent=note.context||"Research topics include rates, inflation, employment, trade, and broad risk sentiment.";
  const s=ds.summary||{};const width=s.range20_high&&s.range20_low?(s.range20_high-s.range20_low)/pipSize(state.pair):null;
  $("pairContextStats").innerHTML=[["Trend backdrop",s.trend||"—"],["14D ATR",s.atr14_pips==null?"—":`${s.atr14_pips} pips`],["Annualized vol",s.annualized_volatility_pct==null?"—":`${s.annualized_volatility_pct}%`],["20D range",width==null?"—":`${Math.round(width)} pips`]].map(([k,v])=>`<div class="context-stat"><span>${k}</span><b>${v}</b></div>`).join("");
  renderPriceChart();renderPairList();renderQuality();renderPaperContext();renderReplay();
}
function calcEma(values,period){if(!values.length)return[];const alpha=2/(period+1),out=[values[0]];for(let i=1;i<values.length;i++)out.push(alpha*values[i]+(1-alpha)*out[i-1]);return out}
function weeklyBars(bars){const groups=new Map();for(const b of bars){const d=new Date(`${b.date}T00:00:00Z`);d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));const key=d.toISOString().slice(0,10);let r=groups.get(key);if(!r){r={date:b.date,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume||0};groups.set(key,r)}else{r.high=Math.max(r.high,b.high);r.low=Math.min(r.low,b.low);r.close=b.close;r.volume+=b.volume||0}}return [...groups.values()]}
function chartSvg(targetId,bars,pair,{ema20=[],ema50=[],highlightLast=false}={}){
  if(!bars.length){$(targetId).innerHTML='<div class="chart-empty">No bars available.</div>';return}
  const W=1000,H=335,L=58,R=16,T=15,B=30,pw=W-L-R,ph=H-T-B;let lo=Math.min(...bars.map(b=>b.low)),hi=Math.max(...bars.map(b=>b.high));if(hi===lo){hi+=.001;lo-=.001}const pad=(hi-lo)*.06;hi+=pad;lo-=pad;
  const y=v=>T+(hi-v)/(hi-lo)*ph,x=i=>L+(i+.5)*pw/bars.length,cw=Math.max(.7,Math.min(7,pw/bars.length*.62));let grid="",candles="";
  for(let j=0;j<=4;j++){const v=hi-(hi-lo)*j/4,yy=T+ph*j/4;grid+=`<line x1="${L}" y1="${yy}" x2="${W-R}" y2="${yy}" stroke="#26343e" stroke-width="1"/><text x="${L-7}" y="${yy+3}" text-anchor="end" fill="#82929f" font-size="10" font-family="ui-monospace, monospace">${v.toFixed(pipDigits(pair))}</text>`}
  bars.forEach((b,i)=>{const up=b.close>=b.open,col=up?"#5ee0aa":"#fa8278",cx=x(i),top=y(Math.max(b.open,b.close)),bottom=y(Math.min(b.open,b.close)),bh=Math.max(1,bottom-top);if(highlightLast&&i===bars.length-1)candles+=`<rect x="${x(i)-pw/bars.length*.45}" y="${T}" width="${pw/bars.length*.9}" height="${ph}" fill="#91c6e00d" stroke="#91c6e033"/>`;candles+=`<g><title>${esc(b.date)} · O ${moneyPrice(b.open,pair)} H ${moneyPrice(b.high,pair)} L ${moneyPrice(b.low,pair)} C ${moneyPrice(b.close,pair)}</title><line x1="${cx}" y1="${y(b.high)}" x2="${cx}" y2="${y(b.low)}" stroke="${col}" stroke-width="1"/><rect x="${cx-cw/2}" y="${top}" width="${cw}" height="${bh}" fill="${col}" rx=".5"/></g>`});
  const path=(values,color)=>values.length?`<path d="${values.map((v,i)=>`${i?"L":"M"}${x(i)},${y(v)}`).join(" ")}" fill="none" stroke="${color}" stroke-width="1.5" opacity=".9" vector-effect="non-scaling-stroke"/>`:"";
  let overlays="";if(ema20.length)overlays+=path(ema20,"#75b9e8");if(ema50.length)overlays+=path(ema50,"#e8c27b");
  const swings=[];for(let i=3;i<bars.length-3;i++){const w=bars.slice(i-3,i+4);if(bars[i].high===Math.max(...w.map(b=>b.high)))swings.push(`<circle cx="${x(i)}" cy="${y(bars[i].high)}" r="2.2" fill="#eac27c"><title>Swing high · ${esc(bars[i].date)}</title></circle>`);if(bars[i].low===Math.min(...w.map(b=>b.low)))swings.push(`<circle cx="${x(i)}" cy="${y(bars[i].low)}" r="2.2" fill="#92bfe3"><title>Swing low · ${esc(bars[i].date)}</title></circle>`)}
  const labels=[0,Math.floor((bars.length-1)/2),bars.length-1].filter((v,i,a)=>a.indexOf(v)===i);const dates=labels.map(i=>`<text x="${x(i)}" y="${H-8}" text-anchor="middle" fill="#82929f" font-size="10" font-family="ui-monospace, monospace">${bars[i].date.slice(0,7)}</text>`).join("");
  $(targetId).innerHTML=`<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Historical candlestick chart for ${pair}">${grid}${candles}${overlays}${swings.join("")}${dates}</svg>`;
}
function renderPriceChart(){
  if(!state.data?.bars?.length)return;const tf=$("timeframeSelect").value,all=tf==="1w"?weeklyBars(state.data.bars):state.data.bars,choice=$("rangeSelect").value;let limit=choice==="all"?all.length:Number(choice);if(tf==="1w"&&choice!=="all")limit=choice==="90"?13:52;const n=Math.min(limit,all.length),bars=all.slice(-n),start=all.length-n,closes=all.map(b=>b.close);const ema20=$("ema20Toggle").checked?calcEma(closes,20).slice(start):[],ema50=$("ema50Toggle").checked?calcEma(closes,50).slice(start):[];
  chartSvg("priceChart",bars,state.pair,{ema20,ema50});$("chartTimeframeFoot").textContent=tf==="1w"?"Weekly bars aggregated from daily history":"Completed daily OHLC · no live feed";
}
function renderPairList(){
  const query=($("pairFilter").value||"").toUpperCase();const items=PAIRS.filter(p=>!query||p.includes(query)||pairName(p).toUpperCase().includes(query));
  $("pairList").innerHTML=items.map(p=>{const d=state.dataByPair[p],b=d?.bars||[],last=b.at(-1),prev=b.at(-2),pct=last&&prev?(last.close/prev.close-1)*100:null;return `<button class="pair-row ${p===state.pair?"selected":""}" data-pair="${p}"><span><span class="pair-code">${p.slice(0,3)}/${p.slice(3)}</span><span class="pair-name">${pairName(p)}</span></span><span class="pair-price">${last?moneyPrice(last.close,p):"Load history"}</span><span class="pair-change ${pct===null?"":pct>=0?"up":"down"}">${pct===null?(d?.synthetic?"DEMO":"—"): `${pct>=0?"+":""}${pct.toFixed(2)}%`}</span></button>`}).join("");
  document.querySelectorAll(".pair-row").forEach(b=>b.addEventListener("click",()=>selectPair(b.dataset.pair)));
}
async function loadBoard(){try{state.board=await api("/api/board");renderBoard()}catch(e){toast(e.message,true)}}
function renderBoard(){
  const b=state.board;if(!b)return;const s=b.summary||{};$("boardLoaded").textContent=s.loaded_pairs??0;$("boardHistorical").textContent=`${s.historical_pairs??0} real · ${s.synthetic_pairs??0} demo`;$("boardBreadth").textContent=`${s.up_today??0} / ${s.down_today??0}`;$("boardAsOf").textContent=s.as_of||"—";
  const curr=b.currencies||[];if(!curr.length){$("currencyStrength").innerHTML='<div class="empty-row">Load historical pair data to calculate currency strength. Synthetic demo series are excluded from these scores.</div>'}else{const max=Math.max(1,...curr.map(c=>Math.abs(c.score_pct)));$("currencyStrength").innerHTML=curr.map(c=>{const w=Math.min(47,Math.abs(c.score_pct)/max*47),left=c.score_pct>=0?50:50-w;return `<div class="strength-row"><span class="strength-code">${c.currency}</span><span class="strength-name">${esc(c.name)}</span><div class="strength-track"><i class="${c.score_pct>=0?"pos":"neg"}" style="left:${left}%;width:${w}%"></i></div><b class="${c.score_pct>=0?"up":"down"}">${c.score_pct>0?"+":""}${c.score_pct.toFixed(2)}%</b><small>${c.pairs} pairs</small></div>`}).join("")}
  const rows=b.pairs||[];$("boardRows").innerHTML=rows.length?rows.map(r=>`<tr class="board-pair-row" data-pair="${r.pair}"><td><button class="pair-link" data-pair="${r.pair}">${r.pair.slice(0,3)}/${r.pair.slice(3)}${r.synthetic?'<small class="demo-flag">DEMO</small>':""}</button></td><td>${moneyPrice(r.last,r.pair)}</td><td class="${(r.daily_pct||0)>=0?"up":"down"}">${r.daily_pct==null?"—":`${r.daily_pct>0?"+":""}${r.daily_pct.toFixed(2)}%`}</td><td>${r.weekly_pct==null?"—":`${r.weekly_pct>0?"+":""}${r.weekly_pct.toFixed(2)}%`}</td><td>${r.monthly_pct==null?"—":`${r.monthly_pct>0?"+":""}${r.monthly_pct.toFixed(2)}%`}</td><td>${r.atr14_pips==null?"—":`${r.atr14_pips}`}</td><td>${esc(r.trend||"—")}</td></tr>`).join(""):'<tr><td colspan="7" class="empty-row">Load core pairs or all 28 pairs to populate the board.</td></tr>';
  document.querySelectorAll(".pair-link").forEach(el=>el.addEventListener("click",()=>{selectPair(el.dataset.pair);setTab("overview")}));
}
async function loadBoardPairs(pairs,button){button.disabled=true;const old=button.textContent;button.textContent="Loading historical series…";try{const r=await api("/api/board/load",body({pairs}));state.board=r.board;renderBoard();const real=Object.values(r.loaded).filter(x=>x.ok&&!x.synthetic).length;toast(`Loaded ${real} historical pair series; provider fallbacks are labeled demo.`)}catch(e){toast(e.message,true)}finally{button.disabled=false;button.textContent=old}}
$("loadMajorsBtn").addEventListener("click",e=>loadBoardPairs(CORE_PAIRS,e.currentTarget));$("loadAllPairsBtn").addEventListener("click",e=>loadBoardPairs(PAIRS,e.currentTarget));
$("pairFilter").addEventListener("input",renderPairList);
function renderReplay(){
  const bars=state.data?.bars||[];if(!bars.length){$("replaySource").textContent="Load a pair in the explorer";return}
  if(state.replayPair!==state.pair){state.replayPair=state.pair;state.replayIndex=bars.length-1}
  const i=Math.max(0,Math.min(bars.length-1,state.replayIndex)),bar=bars[i],prev=bars[i-1];state.replayIndex=i;$("replayRange").max=bars.length-1;$("replayRange").value=i;$("replayPairTitle").textContent=`${state.pair.slice(0,3)}/${state.pair.slice(3)}`;$("replayDate").textContent=bar.date;$("replaySource").textContent=state.data.synthetic?"Synthetic demo · not historical":state.data.source;$("replaySource").classList.toggle("synthetic",!!state.data.synthetic);
  const move=prev?(bar.close/prev.close-1)*100:null,range=(bar.high-bar.low)/pipSize(state.pair);$("replayOHLC").innerHTML=[["OPEN",bar.open],["HIGH",bar.high],["LOW",bar.low],["CLOSE",bar.close]].map(([k,v])=>`<div><span>${k}</span><b>${moneyPrice(v,state.pair)}</b></div>`).join("");$("replayProgress").textContent=`BAR ${i+1} OF ${bars.length} · ${move==null?"—":`${move>=0?"+":""}${move.toFixed(2)}%`} daily change`;$("replayDescription").textContent=`Daily range ${range.toFixed(1)} pips.${state.data.synthetic?" Demo bars are synthetic, not market history.":" Replay uses completed historical daily bars only."}`;
  const segment=bars.slice(Math.max(0,i-89),i+1);chartSvg("replayChart",segment,state.pair,{highlightLast:true});
}
$("replayRange").addEventListener("input",e=>{state.replayIndex=Number(e.target.value);renderReplay()});$("replayPrev").addEventListener("click",()=>{state.replayIndex=Math.max(0,state.replayIndex-1);renderReplay()});$("replayNext").addEventListener("click",()=>{state.replayIndex=Math.min((state.data?.bars.length||1)-1,state.replayIndex+1);renderReplay()});
function stopReplay(){if(state.replayTimer){clearInterval(state.replayTimer);state.replayTimer=null}$("replayPlay").textContent="Play"}
$("replayPlay").addEventListener("click",()=>{if(state.replayTimer){stopReplay();return}if(!state.data?.bars?.length)return;$("replayPlay").textContent="Pause";state.replayTimer=setInterval(()=>{if(state.replayIndex>=state.data.bars.length-1){stopReplay();return}state.replayIndex+=1;renderReplay()},Number($("replaySpeed").value))});$("replaySpeed").addEventListener("change",()=>{if(state.replayTimer){stopReplay();$("replayPlay").click()}});
$("rangeSelect").addEventListener("change",renderPriceChart);$("timeframeSelect").addEventListener("change",renderPriceChart);$("ema20Toggle").addEventListener("change",renderPriceChart);$("ema50Toggle").addEventListener("change",renderPriceChart);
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
$("compareStrategies").addEventListener("click",async e=>{const button=e.currentTarget,old=button.textContent;button.disabled=true;button.textContent="Comparing…";try{const r=await api("/api/compare",body({pair:state.pair,...costSettings()}));$("compareSource").textContent=`${r.pair} · ${r.source}${r.synthetic?" · DEMO":""}`;$("compareRows").innerHTML=r.comparisons.map(x=>`<tr><td>${esc(x.strategy)}</td><td>${x.trade_count}</td><td class="${x.net_pips>=0?"up":"down"}">${signed(x.net_pips)}</td><td>${x.win_rate_pct.toFixed(1)}%</td><td>${x.profit_factor==null?"—":x.profit_factor.toFixed(2)}</td><td>${x.max_drawdown_pips.toFixed(2)}</td><td>${signed(x.average_trade_pips)}</td></tr>`).join("");$("compareNotice").textContent=`${r.notice} Source: ${r.source}${r.synthetic?" (synthetic demo data, not history)":""}.`}catch(err){toast(err.message,true)}finally{button.disabled=false;button.textContent=old}});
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
function renderAll(){renderOverview();if(state.backtest)resetBacktest("Pair or data changed. Run the experiment again for this dataset.");$("resultPair").textContent=state.pair;loadLedger();loadBoard()}
async function init(){try{const meta=await api("/api/pairs");PAIRS=meta.pairs;CORE_PAIRS=meta.core_pairs;CURRENCY_NAMES=meta.currencies;state.spreads=meta.illustrative_spreads_pips||{};updatePairControls();$("spreadInput").value=state.spreads[state.pair]??1.2;await selectPair(state.pair);await loadLedger()}catch(e){toast(e.message,true);$("priceChart").innerHTML=`<div class="chart-empty">${esc(e.message)}</div>`}}
init();

