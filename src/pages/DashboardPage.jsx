import { useQuery } from 'convex/react'
import { api } from '../../convex/_generated/api'
import { PageHeader, LoadingStatus, Skel, fmt, initials, pressable } from '../components'
import { I } from '../icons'

const DAY = 86_400_000
const dayFmt = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" })
const timeFmt = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" })
const kFmt = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 })
const mFmt = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const mTrim = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 })
const monthFmt = new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" })

/** Thousands of FCFA in a short form: "740 k", "1,16 M". */
function fK(k, trim = false) {
  if (Math.abs(k) < 1000) return `${kFmt.format(k)} k`
  return (trim ? mTrim : mFmt).format(k / 1000) + " M"
}
/** Signed amount with a typographic minus. */
const signed = (n) => (n < 0 ? "−" : "+") + fmt(Math.abs(n))

/** Back-office home: savings and volume, what waits on the back office, field collection, latest activity. */
export default function DashboardPage({ go = () => {} }) {
  const data = useQuery(api.admin.dashboard)
  const now = new Date()

  return (
    <div className="db">
      <PageHeader crumbs={["Tableau de bord"]} title="Tableau de bord"
        sub={dayFmt.format(now) + (data ? ` · données à jour à ${timeFmt.format(now)}` : "")} />
      {data === undefined ? <DashboardSkeleton /> : (
        <>
          <div className="db-r1">
            <SavingsCard data={data} />
            <TodoCard todo={data.todo} go={go} />
          </div>
          <HeatmapCard heatmap={data.heatmap} go={go} />
          <div className="db-r2">
            <LatestClients clients={data.clients} go={go} />
            <RecentTx tx={data.recent} go={go} />
          </div>
        </>
      )}
    </div>
  )
}

function CardHead({ title, sub, onOpen, label, children }) {
  return (
    <div className="db-ch">
      <h2>{title}</h2>
      {sub && <span className="db-ch-sub">{sub}</span>}
      {children}
      {onOpen && (
        <button type="button" className="db-go" onClick={onOpen} aria-label={label}>
          <I.ArrowUR size={16} />
        </button>
      )}
    </div>
  )
}

function SavingsCard({ data }) {
  const { kpis, volume } = data
  const cur = volume[volume.length - 1] ?? { in: 0, out: 0, m: "" }
  const net = cur.in - cur.out
  const txDelta = kpis.txMonth - kpis.txPrevMonth
  // Round the axis up to a "nice" step so the gridlines carry readable values
  const peak = Math.max(1, ...volume.map(v => v.in + v.out))
  const step = [1, 2, 2.5, 5, 10].map(f => f * 10 ** Math.floor(Math.log10(peak / 4))).find(s => s * 4 >= peak)
  const max = step * 4
  const month = monthFmt.format(new Date())
  return (
    <section className="card db-hero" aria-labelledby="db-savings">
      <CardHead title={<span id="db-savings">Épargne totale</span>} />
      <div className="db-herorow">
        <div>
          <div className="db-big"><b>{fmt(kpis.totalSavings)}</b><span>FCFA</span></div>
          <div className="db-sub">
            Solde de {kpis.activeClients} client{kpis.activeClients > 1 ? "s" : ""} actif{kpis.activeClients > 1 ? "s" : ""}
            <span className={"db-chip" + (net < 0 ? " neg" : "")}>{net < 0 ? "−" : "+"}{fK(Math.abs(net))} net en {month}</span>
          </div>
        </div>
        <div className="db-minis">
          <div><b>{kpis.txMonth}</b>{kpis.txPrevMonth > 0 || kpis.txMonth > 0 ? <span className={"db-chip" + (txDelta < 0 ? " neg" : "")}>{txDelta < 0 ? "−" : "+"}{Math.abs(txDelta)}</span> : null}<span>transactions ce mois</span></div>
          <div><b>{kpis.activeClients}</b>{kpis.newClientsMonth > 0 && <span className="db-chip">+{kpis.newClientsMonth}</span>}<span>clients actifs</span></div>
        </div>
      </div>
      <div className="db-chart" role="img" aria-label={`Dépôts et retraits des six derniers mois. ${volume.map(v => `${v.m} : +${fK(v.in)}, −${fK(v.out)}`).join(" ; ")}`}>
        <div className="db-yax" aria-hidden="true">{[4, 3, 2, 1, 0].map(i => <span key={i}>{i ? fK(step * i, true) : "0"}</span>)}</div>
        <div className="db-plot" aria-hidden="true">
          {volume.map((v, n) => {
            const last = n === volume.length - 1
            return (
              <div key={v.m + n} className={"db-col" + (last ? " now" : "")}>
                {last && <div className="db-tip" style={{ bottom: `calc(${(v.in + v.out) / max * 100}% + 34px)` }}>+{fK(v.in)} · −{fK(v.out)}</div>}
                <div className="d" style={{ height: `${v.in / max * 100}%` }} />
                <div className="o" style={{ height: `${v.out / max * 100}%` }} />
                <label>{v.m}</label>
              </div>
            )
          })}
        </div>
      </div>
      <div className="db-cfoot" aria-hidden="true">
        <span><i style={{ background: "var(--ink-strong)" }} />Dépôts</span>
        <span><i style={{ background: "#d9d6ce" }} />Retraits</span>
      </div>
    </section>
  )
}

function TodoCard({ todo, go }) {
  const tasks = []
  const d = todo.disbursements
  if (d.count) tasks.push({
    n: d.count, urgent: true, pri: true, page: "tx", btn: "Examiner",
    title: d.count > 1 ? "Décaissements à approuver" : "Décaissement à approuver",
    sub: `${fmt(d.amount)} FCFA${d.oldest ? ` · depuis le ${shortDate(d.oldest)}` : ""}`,
  })
  const g = todo.discrepancies
  if (g.count) tasks.push({
    n: g.count, urgent: true, page: "reconciliation", btn: "Voir",
    title: g.count > 1 ? "Écarts de caisse" : "Écart de caisse",
    sub: g.latest ? `${g.latest.agent} · ${signed(g.latest.variance)} FCFA le ${shortDate(Date.parse(g.latest.date))}` : "7 derniers jours",
  })
  if (todo.openSessions) tasks.push({
    n: todo.openSessions, page: "reconciliation", btn: "Clôturer",
    title: todo.openSessions > 1 ? "Caisses à clôturer" : "Caisse à clôturer",
    sub: "Agents ayant collecté aujourd'hui",
  })
  if (todo.prospects) tasks.push({
    n: todo.prospects, page: "clients", btn: "Vérifier",
    title: todo.prospects > 1 ? "Clients à vérifier" : "Client à vérifier",
    sub: "Inscrits sur le terrain, KYC en attente",
  })
  const l = todo.ledger
  return (
    <section className="card db-todo" aria-labelledby="db-todo">
      <CardHead title={<span id="db-todo">À traiter</span>}>
        <span className="db-count">{tasks.length ? `${tasks.length} tâche${tasks.length > 1 ? "s" : ""}` : "À jour"}</span>
      </CardHead>
      <p className="db-tsub">Ce qui attend votre validation, du plus urgent au moins urgent.</p>
      <ul className="db-tlist">
        {tasks.map(t => (
          <li key={t.title} className={"db-task" + (t.urgent ? " urgent" : "")}>
            <span className="db-tn">{t.n}</span>
            <span className="db-tt"><b>{t.title}</b><span>{t.sub}</span></span>
            <button type="button" className={"db-tb" + (t.pri ? " pri" : "")} onClick={() => go(t.page)}>{t.btn}</button>
          </li>
        ))}
        {tasks.length === 0 && (
          <li className="db-task empty"><span className="db-tt"><b>Rien en attente</b><span>Décaissements, écarts, caisses et inscriptions sont à jour.</span></span></li>
        )}
        {l && (
          <li className={"db-task " + (l.ok ? "done" : "urgent")}>
            <span className="db-tn">{l.ok ? <I.Check size={16} /> : <I.Alert size={16} />}</span>
            <span className="db-tt">
              <b>Grand livre d'audit</b>
              <span>{l.failed ? "Contrôle impossible" : l.ok ? "Concordant" : `${l.mismatches} écart${l.mismatches > 1 ? "s" : ""}`} · contrôlé le {shortDate(l.at)} à {timeFmt.format(l.at)}</span>
            </span>
            {!l.ok && <button type="button" className="db-tb" onClick={() => go("reconciliation")}>Voir</button>}
          </li>
        )}
      </ul>
    </section>
  )
}

function shortDate(ts) {
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" }).format(ts)
}

function HeatmapCard({ heatmap, go }) {
  const days = Array.from({ length: 28 }, (_, i) => new Date(heatmap.start + i * DAY))
  const peak = Math.max(1, ...heatmap.agents.flatMap(a => a.days))
  const lvl = (v) => v === 0 ? "" : v <= peak / 4 ? "l1" : v <= peak / 2 ? "l2" : v <= peak * 3 / 4 ? "l3" : "l4"
  const insight = longestGap(heatmap, days)
  return (
    <section className="card" aria-labelledby="db-heat">
      <CardHead title={<span id="db-heat">Collecte par agent</span>} sub="4 dernières semaines · en milliers de FCFA"
        onOpen={() => go("agents")} label="Ouvrir Agents et terminaux" />
      {heatmap.agents.length === 0 ? (
        <p className="db-empty">Aucune collecte sur le terrain ces 4 dernières semaines.</p>
      ) : (
        <div className="db-hm-wrap">
          <table className="db-hm">
            <caption className="sr-only">Montant collecté par agent et par jour</caption>
            <thead>
              <tr>
                <th scope="col"><span className="sr-only">Agent</span></th>
                {days.map((d, i) => {
                  const first = d.getUTCDate() === 1
                  return (
                    <th key={i} scope="col" className={"dl" + (d.getUTCDay() === 0 ? " we" : "") + (i === 27 ? " td" : "") + (first ? " m1" : "")}>
                      {first ? shortDate(d) : d.getUTCDate()}
                    </th>
                  )
                })}
                <th scope="col" className="hd">Total</th>
              </tr>
            </thead>
            <tbody>
              {heatmap.agents.map(a => (
                <tr key={a.id}>
                  <th scope="row" className="an">{a.name}</th>
                  {a.days.map((v, i) => (
                    <td key={i} title={`${a.name} · ${shortDate(days[i])} : ${fmt(v)} FCFA`}>
                      <span className={"cell " + lvl(v) + (i === 27 ? " td" : "")} />
                      <span className="sr-only">{fmt(v)} FCFA</span>
                    </td>
                  ))}
                  <td className="tot">{fK(Math.round(a.total / 1000))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {heatmap.agents.length > 0 && (
        <div className="db-hfoot">
          <div className="db-hleg" aria-hidden="true">Moins<i style={{ background: "var(--canvas)" }} /><i className="l1" /><i className="l2" /><i className="l3" /><i className="l4" />Plus
            <span>max {fK(Math.round(peak / 1000))} par jour</span></div>
          {insight && <div className="db-insight"><I.Alert size={15} />{insight}</div>}
        </div>
      )}
    </section>
  )
}

/** The longest run (3+ days, Sundays aside) without any collection, for an agent who collected in the period. */
function longestGap(heatmap, days) {
  let best = null
  for (const a of heatmap.agents) {
    let start = -1
    for (let i = 0; i <= 28; i++) {
      // Any collection ends a run, Sundays included; idle Sundays just don't count
      const idle = i < 28 && a.days[i] === 0
      if (idle && start < 0 && days[i].getUTCDay() !== 0) start = i
      if (!idle && start >= 0) {
        const len = days.slice(start, i).filter(d => d.getUTCDay() !== 0).length
        // Before an agent's first collection is a later start, not a gap
        const started = a.days.slice(0, start).some(v => v > 0)
        let to = i - 1
        while (days[to].getUTCDay() === 0) to--
        if (started && len >= 3 && (!best || len > best.len)) best = { name: a.name, from: start, to, len }
        start = -1
      }
    }
  }
  if (!best) return null
  return `${best.name} n'a rien collecté du ${shortDate(days[best.from])} au ${shortDate(days[best.to])}`
}

const CLIENT_TAG = { actif: ["", "Actif"], attente: [" w", "KYC en attente"], archive: [" n", "Archivé"] }

function LatestClients({ clients, go }) {
  return (
    <section className="card" aria-labelledby="db-clients">
      <CardHead title={<span id="db-clients">Derniers clients</span>} onOpen={() => go("clients")} label="Ouvrir Clients" />
      <ul className="db-list">
        {clients.map(c => {
          const [cls, label] = CLIENT_TAG[c.status] ?? CLIENT_TAG.attente
          return (
            <li key={c.id} className="db-row" {...pressable(() => go("clients"), `Ouvrir Clients · ${c.name}`)}>
              <span className="db-av" aria-hidden="true">{initials(c.name)}</span>
              <span className="db-rt"><span className="n">{c.name}</span><span className="s">{c.phone} · {c.agent}</span></span>
              <span className="db-v">{fmt(c.balance)}<small>FCFA</small><br /><span className={"db-tag" + cls}>{label}</span></span>
            </li>
          )
        })}
        {clients.length === 0 && <li className="db-empty">Aucun client pour le moment.</li>}
      </ul>
    </section>
  )
}

function RecentTx({ tx, go }) {
  return (
    <section className="card" aria-labelledby="db-tx">
      <CardHead title={<span id="db-tx">Transactions récentes</span>} sub="Tous canaux" onOpen={() => go("tx")} label="Ouvrir Transactions" />
      <ul className="db-list">
        {tx.map(t => (
          <li key={t.id} className="db-row" {...pressable(() => go("tx"), `Ouvrir Transactions · ${t.label} ${t.client}`)}>
            <span className={"db-ti " + t.type} aria-hidden="true">{t.type === "out" ? <I.ArrowUR size={18} /> : <I.ArrowDR size={18} />}</span>
            <span className="db-rt"><span className="n">{t.client}</span><span className="s">{fmtWhen(t.timestamp)} · {t.label === "Décaissement" ? `Décaissement · ${t.channel}` : `${t.channel} · ${t.agent}`}</span></span>
            <span className={"db-v " + (t.type === "out" ? "vout" : "vin")}>
              {t.type === "out" ? "−" : "+"}{fmt(t.amount)}
              {t.status === "en attente" && <><br /><span className="db-tag w">À approuver</span></>}
              {t.status === "annulée" && <><br /><span className="db-tag n">Annulée</span></>}
            </span>
          </li>
        ))}
        {tx.length === 0 && <li className="db-empty">Aucun mouvement pour le moment.</li>}
      </ul>
    </section>
  )
}

/** "15:35" today, "hier, 15:35", else "8 déc., 15:35". */
function fmtWhen(ts) {
  const t = timeFmt.format(ts)
  const d = new Date(ts), today = new Date()
  const days = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / DAY)
  if (days === 0) return t
  if (days === 1) return `hier, ${t}`
  return `${new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(ts)}, ${t}`
}

/** Same layout as the loaded dashboard. */
function DashboardSkeleton() {
  const card = (h) => (
    <div className="card" style={{ padding: 24, minHeight: h }} aria-hidden="true">
      <Skel w="30%" h={14} />
      <Skel w="45%" h={40} style={{ margin: "16px 0 24px" }} />
      <Skel h={h - 130} r={12} />
    </div>
  )
  return (
    <>
      <LoadingStatus label="Chargement du tableau de bord…" />
      <div className="db-r1">{card(440)}{card(440)}</div>
      {card(320)}
      <div className="db-r2">{card(360)}{card(360)}</div>
    </>
  )
}
