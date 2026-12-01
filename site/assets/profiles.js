/* Grow Insights — product-centric and customer-centric pages.
   #/product/<sku>     one product: sales, channels, who buys it, what it's bought with, returns, installed base, stock
   #/account/<id>      one B2B account: sales, basket, peers, cost to serve, credits, open orders, order history
   #/customer/<id>     one DTC customer: orders, devices, Grow Cloud, what to offer next
   #/segments          DTC customers by behaviour (recency × frequency), with who's in each segment */
const GI = window.GI;
const { sql, fmt, esc, card, table, chart, kpi } = GI;
const D = s => `DATE '${s}'`;
const q = s => `'${String(s).replace(/'/g, "''")}'`;
const L12 = () => [GI.addDays(GI.asOf, -364), GI.asOf];
const P12 = () => [GI.addDays(GI.asOf, -729), GI.addDays(GI.asOf, -365)];
const between = ([a, b], col = "order_date") => `${col} BETWEEN ${D(a)} AND ${D(b)}`;
const chg = (cur, prev) => (prev ? fmt.delta(cur, prev) : cur ? '<span class="pill info">new</span>' : "–");
const pctOr = v => (v == null || !isFinite(v) ? "–" : fmt.pct(v));
// percentage-point change where a rise is bad (returns, credits)
const ppBad = (cur, prev) => { const c = (cur - prev) * 100; const cls = Math.abs(c) < 0.05 ? "flat" : c > 0 ? "down" : "up";
  return `<span class="${cls}">${c > 0 ? "+" : c < 0 ? "−" : ""}${Math.abs(c).toFixed(1)} pts</span>`; };
const COUNTRY = { US: "USA", CA: "Canada", UK: "UK", EU: "Netherlands", AU: "Australia" };
const MN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pnav = items => `<nav class="pnav" aria-label="On this page">${items.map(([id, l]) => `<a href="#${id}" data-jump="${id}">${l}</a>`).join("")}</nav>`;
const sec = (id, title, sub, body, extra) => card(title, sub, body, extra).replace("<section class=\"card\">", `<section class="card" id="${id}">`);
// in-page jumps without touching the hash router
document.addEventListener("click", e => { const a = e.target.closest("a[data-jump]"); if (!a) return; e.preventDefault(); document.getElementById(a.dataset.jump)?.scrollIntoView({ behavior: "smooth" }); });

// monthly revenue, one bar per year for each calendar month (the "same month last year" view)
async function monthlyByYear(id, where) {
  const rows = await sql(`SELECT year(order_date) AS y, month(order_date) AS m, SUM(revenue) AS v FROM sales WHERE ${where} GROUP BY 1, 2 ORDER BY 1, 2`);
  const years = [...new Set(rows.map(r => r.y))].slice(-3);
  const cols = [GI.css("borderStrong"), GI.series(0), GI.series(2)].slice(-years.length);
  chart(id, { type: "bar", data: { labels: MN, datasets: years.map((y, i) => ({ label: String(y) + (y === +GI.asOf.slice(0, 4) ? " (to date)" : ""), data: MN.map((_, m) => rows.find(r => r.y === y && r.m === m + 1)?.v ?? null), backgroundColor: cols[i], borderRadius: 3 })) },
    options: { scales: { y: { ticks: GI.moneyTick } }, plugins: { tooltip: GI.moneyTip } } });
}

// ═════════════════════════ Product profile ═════════════════════════
GI.views.product = {
  filters: [], intro: "",
  async load(id) {
    this.picker = !id;
    if (id) { const [p] = await sql(`SELECT * FROM products WHERE sku = ${q(id)}`); this.p = p; }
  },
  title() { return this.picker ? "Product profiles" : this.p ? esc(this.p.product_name) : "Product not found"; },
  async html() {
    if (this.picker) {
      const rows = await sql(`SELECT p.sku, p.product_name, p.category, SUM(s.revenue) FILTER (WHERE ${between(L12(), "s.order_date")}) AS l12
        FROM products p LEFT JOIN sales s USING (sku) GROUP BY ALL ORDER BY l12 DESC NULLS LAST`);
      return `<p class="crumb">Pick a product</p><div class="picker">${rows.map(r => `<a href="${GI.href("product", r.sku)}"><span>${esc(r.product_name)}<br><small>${esc(r.category)}</small></span><small class="num">${r.l12 ? fmt.money(r.l12) : ""}</small></a>`).join("")}</div>`;
    }
    const p = this.p;
    if (!p) return `<p>No product with that SKU. <a href="#/product">Pick a product</a></p>`;
    const S = q(p.sku), l = L12(), pr = P12(), A = GI.asOf;
    const [[k], ch, accts, buyers, together, next, inv, dev] = await Promise.all([
      sql(`SELECT SUM(revenue) FILTER (WHERE ${between(l)}) AS rev, SUM(revenue) FILTER (WHERE ${between(pr)}) AS prev,
          SUM(units) FILTER (WHERE ${between(l)}) AS units, SUM(units) FILTER (WHERE ${between(pr)}) AS prev_units,
          SUM(gross_margin) FILTER (WHERE ${between(l)}) AS gm, SUM(returned_units) FILTER (WHERE ${between(l)}) AS ret,
          SUM(returned_units) FILTER (WHERE ${between(pr)}) AS prev_ret, COUNT(DISTINCT order_id) FILTER (WHERE ${between(l)}) AS orders,
          SUM(gross_sales) FILTER (WHERE ${between(l)}) AS gross, SUM(discount) FILTER (WHERE ${between(l)}) AS disc,
          CAST(MIN(order_date) AS VARCHAR) AS first_sale FROM sales WHERE sku = ${S}`),
      sql(`SELECT channel, SUM(revenue) FILTER (WHERE ${between(l)}) AS rev, SUM(revenue) FILTER (WHERE ${between(pr)}) AS prev,
          SUM(units) FILTER (WHERE ${between(l)}) AS units, SUM(gross_margin) FILTER (WHERE ${between(l)}) AS gm,
          SUM(net_sales) FILTER (WHERE ${between(l)}) / SUM(units) FILTER (WHERE ${between(l)}) AS price,
          SUM(returned_units) FILTER (WHERE ${between(l)}) / SUM(units) FILTER (WHERE ${between(l)}) AS rr
        FROM sales WHERE sku = ${S} GROUP BY 1 ORDER BY rev DESC NULLS LAST`),
      sql(`SELECT c.customer_id, c.customer_name, c.customer_type, SUM(s.revenue) FILTER (WHERE ${between(l, "s.order_date")}) AS rev,
          SUM(s.revenue) FILTER (WHERE ${between(pr, "s.order_date")}) AS prev, SUM(s.units) FILTER (WHERE ${between(l, "s.order_date")}) AS units
        FROM sales s JOIN customers c USING (customer_id) WHERE s.sku = ${S} AND s.channel_group = 'B2B' GROUP BY ALL
        HAVING SUM(s.revenue) FILTER (WHERE ${between(l, "s.order_date")}) > 0 OR SUM(s.revenue) FILTER (WHERE ${between(pr, "s.order_date")}) > 0 ORDER BY rev DESC NULLS LAST LIMIT 12`),
      sql(`WITH b AS (SELECT customer_id, MIN(order_date) AS d FROM sales WHERE sku = ${S} AND channel = 'Web Store' GROUP BY 1)
        SELECT COUNT(*) AS buyers, AVG(CASE WHEN EXISTS (SELECT 1 FROM order_summary o WHERE o.customer_id = b.customer_id AND o.order_date > b.d) THEN 1 ELSE 0 END)
          FILTER (WHERE d <= ${D(A)} - 180) AS repeat_rate FROM b`),
      sql(`WITH o AS (SELECT DISTINCT order_id FROM sales WHERE sku = ${S} AND ${between(l)}),
             tot AS (SELECT COUNT(DISTINCT order_id) AS n FROM sales WHERE ${between(l)}),
             base AS (SELECT sku, COUNT(DISTINCT order_id) / (SELECT n FROM tot) AS p FROM sales WHERE ${between(l)} GROUP BY sku)
        SELECT s.sku, s.product_name, COUNT(DISTINCT s.order_id) AS together, COUNT(DISTINCT s.order_id) / (SELECT COUNT(*) FROM o) AS share,
               COUNT(DISTINCT s.order_id) / (SELECT COUNT(*) FROM o) / ANY_VALUE(base.p) AS lift
        FROM sales s JOIN o USING (order_id) JOIN base USING (sku) WHERE s.sku <> ${S} GROUP BY 1, 2 ORDER BY together DESC LIMIT 8`),
      sql(`WITH b AS (SELECT customer_id, MIN(order_date) AS d FROM sales WHERE sku = ${S} AND channel = 'Web Store' GROUP BY 1)
        SELECT s.sku, s.product_name, COUNT(DISTINCT s.customer_id) AS buyers, COUNT(DISTINCT s.customer_id) / (SELECT COUNT(*) FROM b) AS share
        FROM sales s JOIN b USING (customer_id) WHERE s.channel = 'Web Store' AND s.order_date > b.d GROUP BY 1, 2 ORDER BY buyers DESC LIMIT 6`),
      GI.inventoryPosition(),
      sql(`SELECT COUNT(*) AS registered, COUNT(activated_date) AS activated,
          COUNT(*) FILTER (WHERE last_seen_date >= ${D(A)} - 30) AS online,
          AVG(date_diff('day', purchased_date, activated_date)) AS days_to_activate FROM devices WHERE sku = ${S}`),
    ]);
    this.k = k; this.dev = dev[0];
    const st = inv.find(r => r.sku === p.sku) || {};
    const rr = k.ret / k.units, prr = k.prev_ret / k.prev_units, d0 = dev[0];
    const chT = ch.reduce((a, r) => a + (r.rev || 0), 0);
    ch.forEach(r => (r.share = r.rev / chT));
    const sections = [["p-sales", "Sales"], ["p-channels", "Channels"], ["p-buyers", "Who buys it"], ["p-basket", "Bought with"], ["p-returns", "Returns"], ...(d0.registered ? [["p-devices", "Installed base"]] : []), ["p-stock", "Stock"]];
    const head = k.rev ? `Sold <b>${fmt.int(k.units)} units</b> for <b>${fmt.money(k.rev)}</b> in the last 12 months${k.prev ? `, <b class="${k.rev >= k.prev ? "up" : "down"}">${k.rev >= k.prev ? "up" : "down"} ${fmt.pct(Math.abs(k.rev / k.prev - 1), 0)}</b> on the year before` : " — its first year on sale"}.
        Gross margin <b>${fmt.pct(k.gm / k.rev)}</b>. <b>${fmt.pct(rr)}</b> of units came back${k.prev_units ? ` (${fmt.pct(prr)} the year before${rr > prr * 1.6 ? ` — <b class="down">a jump worth a look</b>` : ""})` : ""}.
        ${d0.registered ? `<b>${fmt.int(d0.online)}</b> of ${fmt.int(d0.registered)} units sold direct are online right now.` : ""}` : `No sales in the last 12 months.`;
    return `<p class="crumb"><a href="#/products">← Products</a> · <a href="#/product">All product profiles</a></p>
      <div class="pills">${[p.sku, p.category, `MSRP $${p.msrp}`, `Unit cost $${(+p.base_unit_cost).toFixed(2)}`, p.protocol, `${p.warranty_months}-month warranty`, `On sale since ${fmt.date(k.first_sale || p.launch_date)}`]
        .filter(Boolean).map(x => `<span class="pill info">${esc(x)}</span>`).join("")}${st.cover_weeks != null && st.cover_weeks < 3 ? '<span class="pill bad">Reorder now</span>' : st.cover_weeks > 20 ? '<span class="pill warn">Overstock</span>' : ""}</div>
      <p class="headline" style="margin-top:14px">${head}</p>
      <div class="kpis">
        ${kpi("Revenue · 12 mo", fmt.money(k.rev), `${chg(k.rev, k.prev)} vs prior 12 mo`)}
        ${kpi("Units · 12 mo", fmt.int(k.units), `${chg(k.units, k.prev_units)} · avg ${fmt.money(k.rev / k.units)} net`)}
        ${kpi("Gross margin", pctOr(k.gm / k.rev), `discounts ${pctOr(k.disc / k.gross)} of gross`)}
        ${kpi("Return rate", pctOr(rr), k.prev_units ? `${ppBad(rr, prr)} vs prior 12 mo` : "")}
        ${d0.registered ? kpi("Devices online", fmt.int(d0.online), `${pctOr(d0.online / d0.activated)} of activated · ${pctOr(d0.activated / d0.registered)} activate`) : ""}
        ${kpi("Weeks of cover", st.cover_weeks != null ? st.cover_weeks.toFixed(1) : "–", st.on_hand_units != null ? `${fmt.int(st.on_hand_units)} on hand · sells ${fmt.int(st.weekly_units)}/wk` : "")}
      </div>
      ${pnav(sections)}
      <div class="stack">
        ${sec("p-sales", "Monthly revenue by year", "Each month next to the same month in earlier years", GI.chartBox("pp-month"))}
        ${sec("p-channels", "By channel", "Last 12 months vs the 12 before · price = average net selling price per unit", table([
          { k: "channel", l: "Channel" }, { k: "rev", l: "Revenue", r: 1, f: v => fmt.money(v), bar: 1 }, { k: "prev", l: "vs prior", r: 1, f: (v, r) => chg(r.rev, r.prev) },
          { k: "share", l: "Share", r: 1, f: v => pctOr(v) }, { k: "units", l: "Units", r: 1, f: fmt.int }, { k: "price", l: "Avg price", r: 1, f: v => (v ? "$" + v.toFixed(2) : "–") },
          { k: "gm", l: "GM %", r: 1, f: (v, r) => pctOr(v / r.rev) }, { k: "rr", l: "Return rate", r: 1, f: v => pctOr(v) }], ch))}
        <div class="grid g2" id="p-buyers">
          ${card("Top accounts buying it", "B2B, last 12 months vs the 12 before", accts.length ? table([{ k: "customer_name", l: "Account", f: (v, r) => GI.accountLink(r.customer_id, v) }, { k: "customer_type", l: "Type" },
            { k: "rev", l: "Revenue", r: 1, f: v => fmt.money(v), bar: 1 }, { k: "prev", l: "vs prior", r: 1, f: (v, r) => chg(r.rev, r.prev) }, { k: "units", l: "Units", r: 1, f: fmt.int }], accts) : `<p class="note">No wholesale sales.</p>`)}
          ${card("What its buyers do next", `Web Store customers who bought it (${fmt.int(buyers[0].buyers)}) — share who later bought each product${buyers[0].repeat_rate != null ? ` · ${fmt.pct(buyers[0].repeat_rate, 0)} ordered again` : ""}`,
            next.length ? table([{ k: "product_name", l: "Later bought", f: (v, r) => GI.productLink(r.sku, v) }, { k: "buyers", l: "Customers", r: 1, f: fmt.int }, { k: "share", l: "Share", r: 1, f: v => pctOr(v), bar: 1 }], next) : `<p class="note">Not sold direct.</p>`)}
        </div>
        ${sec("p-basket", "Frequently bought together", "Orders in the last 12 months that included this product · lift = how much more often than in an average order", table([
          { k: "product_name", l: "Also in the order", f: (v, r) => GI.productLink(r.sku, v) }, { k: "together", l: "Orders", r: 1, f: fmt.int },
          { k: "share", l: "Share of its orders", r: 1, f: v => pctOr(v), bar: 1 }, { k: "lift", l: "Lift", r: 1, f: v => (v ? `${v.toFixed(1)}×` : "–") }], together))}
        ${sec("p-returns", "Returns by reason", "Returned units by the quarter they were sold, with the return rate", GI.chartBox("pp-ret"))}
        ${d0.registered ? sec("p-devices", "Installed base", `Units sold direct that customers registered in the app · ${d0.days_to_activate != null ? `activated ${d0.days_to_activate.toFixed(1)} days after purchase on average` : ""} · online = checked in during the last 30 days`, `<div class="grid g2">${GI.chartBox("pp-act")}${GI.chartBox("pp-online")}</div>`) : ""}
        ${sec("p-stock", "Stock vs sell-through", "Weekly units sold (all channels) and units on hand, last 26 weeks", GI.chartBox("pp-stock"))}
      </div>`;
  },
  async after() {
    if (this.picker || !this.p) return;
    const S = q(this.p.sku), A = GI.asOf;
    await monthlyByYear("pp-month", `sku = ${S}`);
    const r = await sql(`SELECT CAST(date_trunc('quarter', o.order_date) AS VARCHAR) AS qtr, l.return_reason AS reason, SUM(l.returned_units) AS ret, SUM(l.units) AS units
      FROM order_lines l JOIN orders o USING (order_id) WHERE l.sku = ${S} AND o.order_date < date_trunc('quarter', ${D(A)}) GROUP BY 1, 2 ORDER BY 1`);
    const qs = [...new Set(r.map(x => x.qtr))], reasons = [...new Set(r.filter(x => x.reason).map(x => x.reason))].sort();
    const ql = s => `Q${Math.floor((+s.slice(5, 7) - 1) / 3) + 1} ${s.slice(2, 4)}`;
    chart("pp-ret", { data: { labels: qs.map(ql), datasets: [
      ...reasons.map((rs, i) => ({ type: "bar", label: rs, data: qs.map(x => r.filter(y => y.qtr === x && y.reason === rs).reduce((a, y) => a + y.ret, 0)), backgroundColor: rs.startsWith("Conn") ? GI.css("bad") : GI.series(i), stack: "s", borderRadius: 2, yAxisID: "y" })),
      { type: "line", label: "Return rate", data: qs.map(x => { const g = r.filter(y => y.qtr === x); return g.reduce((a, y) => a + y.ret, 0) / g.reduce((a, y) => a + y.units, 0); }), borderColor: GI.css("text"), pointRadius: 2.5, tension: .25, yAxisID: "y2" }] },
      options: { scales: { x: { stacked: true }, y: { stacked: true, title: { display: true, text: "units returned" } }, y2: { position: "right", grid: { display: false }, border: { display: false }, ticks: GI.pctTick, min: 0 } },
        plugins: { tooltip: { callbacks: { label: c => c.dataset.yAxisID === "y2" ? ` Return rate: ${fmt.pct(c.parsed.y)}` : ` ${c.dataset.label}: ${fmt.int(c.parsed.y)}` } } } } });
    if (this.dev.registered) {
      const a = await sql(`SELECT CAST(date_trunc('month', activated_date) AS VARCHAR) AS m, COUNT(*) AS n FROM devices WHERE sku = ${S} AND activated_date IS NOT NULL AND activated_date < date_trunc('month', ${D(A)}) GROUP BY 1 ORDER BY 1`);
      chart("pp-act", { type: "bar", data: { labels: a.map(x => fmt.mon(x.m)), datasets: [{ label: "Activations per month", data: a.map(x => x.n), backgroundColor: GI.series(1), borderRadius: 2 }] } });
      const o = await sql(`SELECT CAST(date_trunc('quarter', purchased_date) AS VARCHAR) AS qtr, COUNT(*) FILTER (WHERE last_seen_date >= ${D(A)} - 30) / COUNT(*) AS online,
          COUNT(*) FILTER (WHERE date_diff('day', activated_date, last_seen_date) < 90 AND last_seen_date < ${D(A)} - 30) / COUNT(*) AS early_drop
        FROM devices WHERE sku = ${S} AND activated_date IS NOT NULL AND purchased_date < ${D(A)} - 60 GROUP BY 1 ORDER BY 1`);
      chart("pp-online", { type: "line", data: { labels: o.map(x => `Q${Math.floor((+x.qtr.slice(5, 7) - 1) / 3) + 1} ${x.qtr.slice(2, 4)}`), datasets: [
        { label: "Still online, by purchase quarter", data: o.map(x => x.online), borderColor: GI.series(0), backgroundColor: GI.series(0) + "22", fill: true, tension: .3, pointRadius: 2.5 },
        { label: "Dropped offline within 90 days", data: o.map(x => x.early_drop), borderColor: GI.css("bad"), tension: .3, pointRadius: 2.5 }] },
        options: { scales: { y: { ticks: GI.pctTick, min: 0, max: 1 } }, plugins: { tooltip: { callbacks: { label: c => ` ${c.dataset.label}: ${fmt.pct(c.parsed.y)}` } } } } });
    }
    const w = await sql(`SELECT CAST(i.week_start AS VARCHAR) AS w, i.on_hand_units AS oh, COALESCE(SUM(s.units), 0) AS u FROM inventory_weekly i
      LEFT JOIN sales s ON s.sku = i.sku AND s.week_start = i.week_start WHERE i.sku = ${S} AND i.week_start > ${D(A)} - 182 GROUP BY 1, 2 ORDER BY 1`);
    chart("pp-stock", { data: { labels: w.map(x => fmt.date(x.w).replace(/, \d{4}/, "")), datasets: [
      { type: "bar", label: "Units sold", data: w.map(x => x.u), backgroundColor: GI.series(0), borderRadius: 2 },
      { type: "line", label: "On hand", data: w.map(x => x.oh), borderColor: GI.css("text"), pointRadius: 0, tension: .2, borderWidth: 1.8 }] } });
  },
};

// ═════════════════════════ Account profile ═════════════════════════
const CTS = { "Retail Partners": .028, "Pro Installers": .028, Distributors: .035 };   // freight rate; pick & pack is $14/order + $0.18/unit
GI.views.account = {
  filters: [], intro: "",
  async load(id) {
    this.picker = !id;
    if (id) { const [a] = await sql(`SELECT * FROM customers WHERE customer_id = ${q(id)} AND customer_type <> 'Consumer'`); this.a = a; }
  },
  title() { return this.picker ? "Account profiles" : this.a ? esc(this.a.customer_name) : "Account not found"; },
  async html() {
    const health = await GI.accountHealth();
    if (this.picker) {
      return `<p class="crumb">Pick an account</p><div class="picker">${health.map(r => `<a href="${GI.href("account", r.customer_id)}"><span>${esc(r.name)}<br><small>${esc(r.type)} · ${esc(r.status)}</small></span><small class="num">${fmt.money(r.t12)}</small></a>`).join("")}</div>`;
    }
    const a = this.a;
    if (!a) return `<p>No account with that ID. <a href="#/account">Pick an account</a></p>`;
    const id = q(a.customer_id), l = L12(), pr = P12();
    const h = health.find(r => r.customer_id === a.customer_id) || {};
    const [[k], basket, peers, credits, open, orders] = await Promise.all([
      sql(`SELECT SUM(revenue) FILTER (WHERE ${between(l)}) AS rev, SUM(revenue) FILTER (WHERE ${between(pr)}) AS prev,
          COUNT(DISTINCT order_id) FILTER (WHERE ${between(l)}) AS orders, COUNT(DISTINCT order_id) FILTER (WHERE ${between(pr)}) AS prev_orders,
          SUM(gross_margin) FILTER (WHERE ${between(l)}) AS gm, SUM(units) FILTER (WHERE ${between(l)}) AS units,
          SUM(net_sales) FILTER (WHERE ${between(l)}) AS net, SUM(revenue) AS life, ANY_VALUE(channel) AS channel
        FROM sales WHERE customer_id = ${id}`),
      sql(`SELECT sku, product_name, category, SUM(revenue) FILTER (WHERE ${between(l)}) AS cur, SUM(revenue) FILTER (WHERE ${between(pr)}) AS prev,
          SUM(units) FILTER (WHERE ${between(l)}) AS units FROM sales WHERE customer_id = ${id} AND order_date > ${D(pr[0])} - 1 GROUP BY ALL`),
      sql(`WITH s AS (SELECT customer_id, SUM(revenue) AS rev, SUM(gross_margin) AS gm, COUNT(DISTINCT order_id) AS orders FROM sales
                      WHERE ${between(l)} AND channel_group = 'B2B' GROUP BY 1),
             cr AS (SELECT customer_id, SUM(amount) AS credits FROM account_credits WHERE ${between(l, "credit_date")} GROUP BY 1)
        SELECT c.customer_id, s.rev, s.gm / s.rev AS gm_pct, s.rev / s.orders AS aov, s.orders, COALESCE(cr.credits, 0) / s.rev AS credit_pct
        FROM s JOIN customers c USING (customer_id) LEFT JOIN cr USING (customer_id) WHERE c.customer_type = ${q(a.customer_type)} AND s.rev > 0`),
      sql(`SELECT CAST(credit_date AS VARCHAR) AS d, credit_type, amount, credit_id FROM account_credits WHERE customer_id = ${id} ORDER BY credit_date DESC`),
      sql(`SELECT o.order_id, CAST(o.order_date AS VARCHAR) AS d, s.revenue, s.units, date_diff('day', o.order_date, ${D(GI.asOf)}) AS age
        FROM orders o JOIN order_summary s USING (order_id) WHERE o.customer_id = ${id} AND o.ship_date IS NULL ORDER BY o.order_date`),
      sql(`SELECT o.order_id, CAST(o.order_date AS VARCHAR) AS d, CAST(o.ship_date AS VARCHAR) AS shipped, s.revenue, s.units,
          (SELECT COUNT(*) FROM order_lines l WHERE l.order_id = o.order_id) AS lines
        FROM orders o JOIN order_summary s USING (order_id) WHERE o.customer_id = ${id} ORDER BY o.order_date DESC LIMIT 60`),
    ]);
    this.cid = a.customer_id;
    const rate = CTS[k.channel] ?? .028;
    const cts = (k.orders || 0) * 14 + (k.units || 0) * .18 + (k.net || 0) * rate;
    const cr12 = credits.filter(c => c.d >= l[0]).reduce((s, c) => s + c.amount, 0);
    const contrib = (k.gm || 0) - cts - cr12;
    const gm = k.gm / k.rev, aov = k.rev / k.orders;
    // peer comparison
    const med = arr => { const s = arr.filter(v => v != null && isFinite(v)).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
    const rank = peers.slice().sort((x, y) => y.rev - x.rev).findIndex(r => r.customer_id === a.customer_id) + 1;
    const me = peers.find(r => r.customer_id === a.customer_id) || {};
    const peerRows = [["Revenue · 12 mo", me.rev, med(peers.map(r => r.rev)), v => fmt.money(v)], ["Orders · 12 mo", me.orders, med(peers.map(r => r.orders)), fmt.int],
      ["Average order", me.aov, med(peers.map(r => r.aov)), v => fmt.money(v)], ["Gross margin", me.gm_pct, med(peers.map(r => r.gm_pct)), v => fmt.pct(v), true],
      ["Credits as % of sales", me.credit_pct, med(peers.map(r => r.credit_pct)), v => fmt.pct(v, 2), true, true]];
    // basket: products bought this year, plus those dropped
    const cur = basket.filter(r => r.cur > 0).sort((x, y) => y.cur - x.cur), dropped = basket.filter(r => !(r.cur > 0) && r.prev > 0).sort((x, y) => y.prev - x.prev);
    const overdue = ["At risk", "Lapsed", "Overdue"].includes(h.status);
    const head = k.rev > 0 ? `Bought <b>${fmt.money(k.rev)}</b> in the last 12 months${k.prev ? `, <b class="${k.rev >= k.prev ? "up" : "down"}">${k.rev >= k.prev ? "up" : "down"} ${fmt.pct(Math.abs(k.rev / k.prev - 1), 0)}</b> on the year before` : ""}, across ${fmt.int(k.orders)} orders.
        ${h.cadence ? ` Usually reorders every <b>${Math.round(h.cadence)} days</b>; the last order was <b>${fmt.int(h.since)} days ago</b>${overdue ? ` — <b class="down">${h.status.toLowerCase()}</b>` : ""}.` : ""}
        After ${fmt.money(cts)} cost to serve and ${fmt.money(cr12)} of credits, contribution is <b>${fmt.money(contrib)}</b> (${fmt.pct(contrib / k.rev)} of sales).` :
      `No orders in the last 12 months. Last order ${h.last_order ? fmt.date(h.last_order) : "–"}; lifetime ${fmt.money(k.life)}.`;
    const sections = [["a-sales", "Sales"], ["a-basket", "What they buy"], ["a-peers", "vs similar accounts"], ["a-cts", "Cost to serve"], ["a-credits", "Credits"], ["a-open", "Open orders"], ["a-history", "Order history"]];
    return `<p class="crumb"><a href="#/accounts">← Accounts</a> · <a href="#/account">All account profiles</a></p>
      <div class="pills">${[a.customer_type.replace(/s$/, ""), a.account_tier && a.account_tier !== "Pro" && a.account_tier !== "Distributor" ? `Tier ${a.account_tier}` : null, a.city ? `${a.city}, ${COUNTRY[a.region] || a.region}` : COUNTRY[a.region] || a.region,
          a.store_count > 1 ? `${a.store_count} stores` : null, a.payment_terms, a.credit_limit ? `Credit limit ${fmt.money(a.credit_limit)}` : null, a.sales_rep ? `Rep: ${a.sales_rep}` : null, `Customer since ${fmt.date(h.first_order)}`]
        .filter(Boolean).map(x => `<span class="pill info">${esc(x)}</span>`).join("")}<span class="pill ${h.status_cls || "info"}">${esc(h.status || "")}</span></div>
      <p class="headline" style="margin-top:14px">${head}</p>
      <div class="kpis">
        ${kpi("Revenue · 12 mo", fmt.money(k.rev), `${chg(k.rev, k.prev)} vs prior 12 mo`)}
        ${kpi("Orders · 12 mo", fmt.int(k.orders), `avg order ${fmt.money(aov)}`)}
        ${kpi("Last order", h.since != null ? `${fmt.int(h.since)} d ago` : "–", h.cadence ? `usual gap ${Math.round(h.cadence)} d` : "")}
        ${kpi("Gross margin", pctOr(gm), "after restocked returns")}
        ${kpi("Cost to serve", fmt.money(cts), `${pctOr(cts / k.rev)} of sales · ${fmt.money(cts / (k.orders || 1))}/order`)}
        ${kpi("Contribution", fmt.money(contrib), "gross margin − cost to serve − credits")}
      </div>
      ${pnav(sections)}
      <div class="stack">
        ${sec("a-sales", "Monthly revenue by year", "Each month next to the same month in earlier years", GI.chartBox("ap-month"))}
        <div class="grid g-21" id="a-basket">
          ${card("What they buy", `Last 12 months vs the 12 before${dropped.length ? ` · ${dropped.length} product${dropped.length > 1 ? "s" : ""} dropped` : ""}`, `<div class="scroll">${table([
            { k: "product_name", l: "Product", f: (v, r) => GI.productLink(r.sku, v) + (!(r.prev > 0) ? '<span class="tagn new">new</span>' : !(r.cur > 0) ? '<span class="tagn gone">dropped</span>' : "") },
            { k: "cur", l: "Revenue", r: 1, f: v => fmt.money(v || 0), bar: 1 }, { k: "prev", l: "vs prior", r: 1, f: (v, r) => (r.cur > 0 ? chg(r.cur, r.prev) : "–") }, { k: "units", l: "Units", r: 1, f: v => fmt.int(v || 0) }], [...cur, ...dropped])}</div>`)}
          ${card("Category mix", "Share of last-12-month revenue", GI.chartBox("ap-mix"))}
        </div>
        ${sec("a-peers", "vs similar accounts", `${a.customer_type} · ranked <b>#${rank || "–"}</b> of ${peers.length} by revenue · peers = median of all ${a.customer_type.toLowerCase()} with sales in the last 12 months`,
          `<div class="tw"><table class="t"><thead><tr><th>Measure</th><th class="r">This account</th><th class="r">Peer median</th><th class="r">Difference</th></tr></thead><tbody>${peerRows.map(([lbl, mine, theirs, f, pts, lowGood]) =>
            `<tr><td>${lbl}</td><td class="r"><b>${mine == null ? "–" : f(mine)}</b></td><td class="r">${theirs == null ? "–" : f(theirs)}</td><td class="r">${mine == null || !theirs ? "" : pts
              ? `<span class="${(mine >= theirs) !== !!lowGood ? "up" : "down"}">${mine >= theirs ? "+" : "−"}${(Math.abs(mine - theirs) * 100).toFixed(pts && lowGood ? 2 : 1)} pts</span>` : fmt.delta(mine, theirs)}</td></tr>`).join("")}</tbody></table></div>`)}
        <div class="grid g2">
          ${sec("a-cts", "Cost to serve", "Last 12 months · 3PL pick & pack ($14 an order + $0.18 a unit) and outbound freight", `<div class="tw"><table class="t"><tbody>
            <tr><td>Revenue</td><td class="r">${fmt.money(k.rev, "full")}</td></tr><tr><td>Gross margin</td><td class="r">${fmt.money(k.gm, "full")}</td></tr>
            <tr><td>Pick & pack</td><td class="r">−${fmt.money((k.orders || 0) * 14 + (k.units || 0) * .18, "full")}</td></tr><tr><td>Freight out (${fmt.pct(rate)} of net sales)</td><td class="r">−${fmt.money((k.net || 0) * rate, "full")}</td></tr>
            <tr><td>Credits issued</td><td class="r">−${fmt.money(cr12, "full")}</td></tr></tbody><tfoot><tr><td>Contribution</td><td class="r">${fmt.money(contrib, "full")} <small>(${pctOr(contrib / k.rev)})</small></td></tr></tfoot></table></div>`)}
          ${sec("a-credits", "Credits", `Co-op, damage allowances, rebates and return credits · ${credits.length} issued`, `${GI.chartBox("ap-cred", "short")}<div class="scroll" style="max-height:220px">${table([{ k: "d", l: "Date", f: v => fmt.date(v) }, { k: "credit_type", l: "Type" }, { k: "amount", l: "Amount", r: 1, f: v => fmt.money(v, "full") }], credits)}</div>`)}
        </div>
        ${sec("a-open", "Open orders", "Placed but not yet shipped", open.length ? table([{ k: "order_id", l: "Order" }, { k: "d", l: "Ordered", f: v => fmt.date(v) }, { k: "age", l: "Age", r: 1, f: v => `${v} d` }, { k: "units", l: "Units", r: 1, f: fmt.int }, { k: "revenue", l: "Value", r: 1, f: v => fmt.money(v, "full") }], open) : `<p class="note">Nothing open — every order has shipped.</p>`)}
        ${sec("a-history", "Order history", `Most recent ${orders.length} orders`, `<div class="scroll">${table([{ k: "order_id", l: "Order" }, { k: "d", l: "Ordered", f: v => fmt.date(v) }, { k: "shipped", l: "Shipped", f: v => (v ? fmt.date(v) : '<span class="pill warn">open</span>') },
          { k: "lines", l: "Lines", r: 1 }, { k: "units", l: "Units", r: 1, f: fmt.int }, { k: "revenue", l: "Revenue", r: 1, f: v => fmt.money(v, "full"), bar: 1 }], orders)}</div>`)}
      </div>`;
  },
  async after() {
    if (this.picker || !this.a) return;
    const id = q(this.cid), l = L12();
    await monthlyByYear("ap-month", `customer_id = ${id}`);
    const mix = await sql(`SELECT category, SUM(revenue) AS rev FROM sales WHERE customer_id = ${id} AND ${between(l)} GROUP BY 1 ORDER BY 2 DESC`);
    chart("ap-mix", { type: "doughnut", data: { labels: mix.map(r => r.category), datasets: [{ data: mix.map(r => r.rev), backgroundColor: mix.map((_, i) => GI.series(i)), borderColor: GI.css("surface"), borderWidth: 3 }] },
      options: { cutout: "60%", plugins: { tooltip: { callbacks: { label: c => ` ${c.label}: ${fmt.money(c.parsed, "full")}` } } } } });
    const cq = await sql(`WITH s AS (SELECT CAST(date_trunc('quarter', order_date) AS DATE) AS qtr, SUM(revenue) AS rev FROM sales WHERE customer_id = ${id} GROUP BY 1),
        c AS (SELECT CAST(date_trunc('quarter', credit_date) AS DATE) - INTERVAL 3 MONTH AS qtr, SUM(amount) AS cr FROM account_credits WHERE customer_id = ${id} GROUP BY 1)
      SELECT CAST(s.qtr AS VARCHAR) AS qtr, COALESCE(c.cr, 0) / s.rev AS pct FROM s LEFT JOIN c ON CAST(c.qtr AS DATE) = s.qtr ORDER BY 1`);
    chart("ap-cred", { type: "bar", data: { labels: cq.map(x => `Q${Math.floor((+x.qtr.slice(5, 7) - 1) / 3) + 1} ${x.qtr.slice(2, 4)}`), datasets: [{ label: "Credits as % of the quarter's sales", data: cq.map(x => x.pct), backgroundColor: GI.series(2), borderRadius: 2 }] },
      options: { scales: { y: { ticks: { callback: v => `${(v * 100).toFixed(1)}%` } } }, plugins: { tooltip: { callbacks: { label: c => ` ${fmt.pct(c.parsed.y, 2)} of sales` } } } } });
  },
};

// ═════════════════════════ Customer profile (DTC) ═════════════════════════
GI.views.customer = {
  filters: [], intro: "",
  async load(id) {
    this.id = id && /^C\d+$/i.test(id) ? id.toUpperCase() : null;
    if (this.id) { const [c] = await sql(`SELECT c.*, s.segment, s.recency_days, s.frequency, s.monetary, s.devices, s.devices_online, d.starter_type, d.first_promo
      FROM customers c JOIN customer_segments s USING (customer_id) LEFT JOIN dtc_customers d USING (customer_id) WHERE c.customer_id = ${q(this.id)}`); this.c = c; }
  },
  title() { return this.c ? `Customer ${esc(this.c.customer_id)}` : "Customer not found"; },
  async html() {
    const c = this.c;
    if (!c) return `<p>No DTC customer with that ID. Browse <a href="#/segments">customer segments</a> or search for an ID like C001234.</p>`;
    const id = q(c.customer_id);
    const [orders, devices, subs, reco] = await Promise.all([
      sql(`SELECT o.order_id, CAST(o.order_date AS VARCHAR) AS d, o.promo_code, s.revenue, s.units,
          string_agg(p.product_name || CASE WHEN l.units > 1 THEN ' ×' || l.units ELSE '' END, ', ' ORDER BY l.line_no) AS items
        FROM orders o JOIN order_summary s USING (order_id) JOIN order_lines l USING (order_id) JOIN products p USING (sku)
        WHERE o.customer_id = ${id} GROUP BY ALL ORDER BY d DESC, o.order_id DESC`),
      sql(`SELECT d.device_id, p.product_name, d.sku, CAST(d.purchased_date AS VARCHAR) AS purchased, CAST(d.activated_date AS VARCHAR) AS activated,
          CAST(d.last_seen_date AS VARCHAR) AS last_seen, d.via_kit FROM devices d JOIN products p USING (sku) WHERE d.customer_id = ${id} ORDER BY d.purchased_date, p.product_name`),
      sql(`SELECT plan, mrr, CAST(start_date AS VARCHAR) AS start_date, CAST(end_date AS VARCHAR) AS end_date FROM subscriptions WHERE customer_id = ${id} ORDER BY start_date`),
      sql(`WITH mine AS (SELECT DISTINCT sku FROM sales WHERE customer_id = ${id}),
             hub AS (SELECT ANY_VALUE(sku) AS h FROM sales WHERE customer_id = ${id} AND sku IN ('GC-HUB8', 'GC-HUBM', 'GC-KIT-ST', 'GC-KIT-GD')),
             peers AS (SELECT DISTINCT customer_id FROM sales WHERE channel = 'Web Store' AND customer_id <> ${id}
                        AND sku = COALESCE((SELECT h FROM hub), (SELECT ANY_VALUE(sku) FROM mine)))
        SELECT s.sku, s.product_name, COUNT(DISTINCT s.customer_id) / (SELECT COUNT(*) FROM peers) AS share
        FROM sales s JOIN peers USING (customer_id) WHERE s.sku NOT IN (SELECT sku FROM mine) AND s.category NOT IN ('Accessories', 'Kits', 'Hubs & Controllers')
        GROUP BY 1, 2 ORDER BY share DESC LIMIT 3`),
    ]);
    const A = GI.asOf, active = subs.find(s => !s.end_date);
    const status = d => (!d.activated ? ["Never activated", "warn"] : d.last_seen >= GI.addDays(A, -30) ? ["Online", "good"] : ["Offline", "bad"]);
    devices.forEach(d => { [d.status, d.cls] = status(d); });
    const SEGCLS = { Champions: "good", Loyal: "good", New: "info", Promising: "info", "At risk": "warn", Lapsed: "bad", "One-and-done": "bad" };
    const head = `Has placed <b>${fmt.int(c.frequency)} order${c.frequency > 1 ? "s" : ""}</b> worth <b>${fmt.money(c.monetary)}</b> since ${fmt.date(c.first_order_date)}; the last was <b>${fmt.int(c.recency_days)} days ago</b>.
      Owns <b>${fmt.int(c.devices)}</b> connected device${c.devices === 1 ? "" : "s"}, ${fmt.int(c.devices_online)} online now${active ? `, and pays <b>$${active.mrr}/month</b> for ${esc(active.plan)}` : subs.length ? `; cancelled ${esc(subs[subs.length - 1].plan)} on ${fmt.date(subs[subs.length - 1].end_date)}` : ", with no Grow Cloud plan"}.`;
    return `<p class="crumb"><a href="#/segments">← Segments</a></p>
      <div class="pills">${[c.state ? `${c.state}, ${c.region}` : c.region, `Found us via ${c.acquisition_source}`, c.starter_type ? `Started with: ${c.starter_type}` : null, c.first_promo ? `First code: ${c.first_promo}` : null, active ? active.plan : null]
        .filter(Boolean).map(x => `<span class="pill info">${esc(x)}</span>`).join("")}<span class="pill ${SEGCLS[c.segment] || "info"}">${esc(c.segment)}</span></div>
      <p class="headline" style="margin-top:14px">${head}</p>
      <div class="kpis">
        ${kpi("Lifetime revenue", fmt.money(c.monetary), `${fmt.int(c.frequency)} orders · avg ${fmt.money(c.monetary / c.frequency)}`)}
        ${kpi("Last order", `${fmt.int(c.recency_days)} d ago`, fmt.date(orders[0]?.d))}
        ${kpi("Devices online", `${fmt.int(c.devices_online)} / ${fmt.int(c.devices)}`, "checked in within 30 days")}
        ${kpi("Grow Cloud", active ? `$${active.mrr}/mo` : "–", active ? `since ${fmt.date(active.start_date)}` : "not subscribed")}
      </div>
      <div class="grid g-21">
        ${card("Orders", "", `<div class="scroll">${table([{ k: "d", l: "Date", f: v => fmt.date(v) }, { k: "order_id", l: "Order" }, { k: "items", l: "Items", f: v => `<span style="white-space:normal">${esc(v)}</span>` },
          { k: "promo_code", l: "Code", f: v => v || "" }, { k: "revenue", l: "Revenue", r: 1, f: v => fmt.money(v, "full") }], orders)}</div>`)}
        ${card("Offer next", "Most common next products among customers with the same hub, that this customer doesn't own yet",
          reco.length ? `<div class="reco" style="grid-template-columns:1fr">${reco.map(r => `<div><b>${GI.productLink(r.sku, r.product_name)}</b><small>owned by ${fmt.pct(r.share, 0)} of similar customers</small></div>`).join("")}</div>` : `<p class="note">Nothing to suggest yet.</p>`)}
      </div>
      <div style="margin-top:16px">${card("Devices", "Every connected unit this customer kept, from the app registry", devices.length ? `<div class="scroll">${table([
        { k: "product_name", l: "Device", f: (v, r) => GI.productLink(r.sku, v) + (r.via_kit ? ` <small>(in kit)</small>` : "") }, { k: "device_id", l: "Device ID" },
        { k: "purchased", l: "Bought", f: v => fmt.date(v) }, { k: "activated", l: "Activated", f: v => (v ? fmt.date(v) : "–") },
        { k: "last_seen", l: "Last seen", f: v => (v ? fmt.date(v) : "–") }, { k: "status", l: "Status", f: (v, r) => `<span class="pill ${r.cls}">${v}</span>` }], devices)}</div>` : `<p class="note">No connected devices.</p>`)}</div>`;
  },
};

// ═════════════════════════ Segments ═════════════════════════
const SEGMENTS = [
  ["Champions", "4+ orders, bought in the last 150 days", "Early access to new sensors; ask for reviews and referrals"],
  ["Loyal", "2+ orders, bought in the last 180 days", "Bundle the next room: sensors and plugs that pair with what they own"],
  ["New", "First order in the last 90 days", "Onboarding: get every device activated, offer Grow Cloud trial"],
  ["Promising", "One order, 3–8 months ago", "Second-order nudge based on their hub"],
  ["At risk", "2+ orders, nothing for 6–13 months", "Win-back with an accessory or battery refresh; check devices still online"],
  ["Lapsed", "2+ orders, nothing for over 13 months", "Low-cost reactivation only"],
  ["One-and-done", "One order, over 8 months ago", "Suppress from paid retargeting; email only"],
];
GI.views.segments = {
  title: "Customer segments", intro: "Every DTC customer grouped by how recently and how often they buy — click a segment to see who's in it", filters: [],
  sel: "Champions",
  async html() {
    const l = L12();
    const s = await sql(`SELECT s.segment, COUNT(*) AS customers, SUM(s.monetary) AS lifetime, AVG(s.monetary) AS avg_value, AVG(s.frequency) AS avg_orders,
        AVG(s.recency_days) AS avg_recency, AVG(CASE WHEN d.subscribed THEN 1 ELSE 0 END) AS sub_rate,
        SUM(s.devices_online) / NULLIF(SUM(s.devices), 0) AS online_rate, SUM(r.rev) AS rev12
      FROM customer_segments s JOIN dtc_customers d USING (customer_id)
      LEFT JOIN (SELECT customer_id, SUM(revenue) AS rev FROM order_summary WHERE channel = 'Web Store' AND ${between(l)} GROUP BY 1) r USING (customer_id)
      GROUP BY 1`);
    const tot = s.reduce((a, r) => a + r.customers, 0), rev = s.reduce((a, r) => a + (r.rev12 || 0), 0);
    this.stats = SEGMENTS.map(([name, rule, action]) => ({ ...(s.find(r => r.segment === name) || { customers: 0 }), segment: name, rule, action }));
    return `<div class="seg-tiles" id="seg-tiles">${this.stats.map(r => `<button type="button" class="seg-tile" data-s="${esc(r.segment)}" aria-pressed="${r.segment === this.sel}">
        <b>${esc(r.segment)}</b><span class="num">${fmt.int(r.customers)}</span><small>${fmt.pct(r.customers / tot, 0)} of customers · ${fmt.pct((r.rev12 || 0) / rev, 0)} of 12-mo revenue</small></button>`).join("")}</div>
      <div class="stack">
        ${card("Segment summary", "Recency and frequency from Web Store orders; devices and Grow Cloud from the app", table([
          { k: "segment", l: "Segment", f: (v, r) => `<b>${esc(v)}</b><br><small style="color:var(--muted)">${esc(r.rule)}</small>` },
          { k: "customers", l: "Customers", r: 1, f: fmt.int, bar: 1 }, { k: "avg_value", l: "Avg lifetime", r: 1, f: v => fmt.money(v) },
          { k: "avg_orders", l: "Avg orders", r: 1, f: v => (v ? v.toFixed(1) : "–") }, { k: "online_rate", l: "Devices online", r: 1, f: v => pctOr(v) },
          { k: "sub_rate", l: "Grow Cloud", r: 1, f: v => pctOr(v) }, { k: "action", l: "Play", f: v => `<span style="white-space:normal;display:block;min-width:260px">${esc(v)}</span>` }], this.stats))}
        ${card("Value by segment", "Share of customers vs share of the last 12 months' Web Store revenue", GI.chartBox("sg-share"))}
      </div>
      <div style="margin-top:16px" id="seg-list"></div>`;
  },
  async after() {
    const tot = this.stats.reduce((a, r) => a + r.customers, 0), rev = this.stats.reduce((a, r) => a + (r.rev12 || 0), 0);
    chart("sg-share", { type: "bar", data: { labels: this.stats.map(r => r.segment), datasets: [
      { label: "Share of customers", data: this.stats.map(r => r.customers / tot), backgroundColor: GI.css("borderStrong"), borderRadius: 3 },
      { label: "Share of 12-mo revenue", data: this.stats.map(r => (r.rev12 || 0) / rev), backgroundColor: GI.series(0), borderRadius: 3 }] },
      options: { indexAxis: "y", scales: { x: { ticks: GI.pctTick } }, plugins: { tooltip: { callbacks: { label: c => ` ${c.dataset.label}: ${fmt.pct(c.parsed.x)}` } } } } });
    GI.$("#seg-tiles").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; this.sel = b.dataset.s;
      GI.$("#seg-tiles").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x === b)); this.list(); });
    await this.list();
  },
  async list() {
    const rows = await sql(`SELECT s.customer_id, c.region, c.state, CAST(c.first_order_date AS VARCHAR) AS first, s.frequency, s.monetary, s.recency_days,
        s.devices, s.devices_online, d.subscribed, d.starter_type FROM customer_segments s JOIN customers c USING (customer_id) JOIN dtc_customers d USING (customer_id)
      WHERE s.segment = ${q(this.sel)} ORDER BY s.monetary DESC LIMIT 200`);
    const info = this.stats.find(r => r.segment === this.sel);
    GI.$("#seg-list").innerHTML = card(`${esc(this.sel)} — top ${rows.length} by lifetime value`, `${esc(info.rule)} · play: ${esc(info.action)} · click an ID for the full profile`, `<div class="scroll">${table([
      { k: "customer_id", l: "Customer", f: v => GI.customerLink(v) }, { k: "state", l: "Where", f: (v, r) => (v ? `${v}, ${r.region}` : r.region) }, { k: "first", l: "First order", f: v => fmt.date(v) },
      { k: "frequency", l: "Orders", r: 1 }, { k: "monetary", l: "Lifetime", r: 1, f: v => fmt.money(v, "full"), bar: 1 }, { k: "recency_days", l: "Days since", r: 1, f: fmt.int },
      { k: "devices_online", l: "Devices online", r: 1, f: (v, r) => `${v} / ${r.devices}` }, { k: "subscribed", l: "Grow Cloud", f: v => (v ? '<span class="pill good">yes</span>' : "") },
      { k: "starter_type", l: "Started with", f: v => `<small>${esc(v || "")}</small>` }], rows)}</div>`);
  },
};
