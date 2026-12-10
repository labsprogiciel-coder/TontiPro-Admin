import { useState, useMemo } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { api } from '../../convex/_generated/api'
import { I } from '../icons'
import { downloadCsv, errorMessage, fmt, fmtDateTime, fmtPhone, initials, SortHead, pressable, relTime, KpiSkeleton, TableSkeleton, PageHeader, SearchInput, FilterCards, TableHead } from '../components'
import { Pager, usePaged } from '../components/Pager'
import IdDocument from '../components/IdDocument'
import { ACTIVITY, GENDER, MARITAL } from '../components/ClientProfile'
import { useNav } from '../nav'
import { EditClientDialog, NewClientDialog } from '../components/ClientForms'
import { ImportButton } from '../components/ImportDialog'
import { useDialog } from '../components/useDialog'

/**
 * The client's product: a picker of the active products offered in the
 * client's branch for portfolio managers, the product name for everyone else.
 */
function ProductField({ client }) {
  const me = useQuery(api.users.me)
  const catalogue = useQuery(api.portfolio.listProducts)
  const setProduct = useMutation(api.portfolio.setCustomerProduct)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  if (catalogue === undefined) return <span className="cell-sub">…</span>
  const current = catalogue.products.find(p => p.id === client.productId)
  if (!me?.can?.managePortfolio) return <>{current?.name ?? "—"}</>

  const branchId = me.branchId
  const options = catalogue.products.filter(p => p.status === "actif" && p.branchIds.includes(branchId))
  const change = async (value) => {
    setBusy(true)
    setError("")
    try { await setProduct({ customerId: client.id, productId: value || null }) }
    catch (e) { setError(errorMessage(e)) }
    finally { setBusy(false) }
  }
  return (
    <>
      <select className="filter-select" aria-label="Produit" value={client.productId ?? ""} disabled={busy}
              onChange={e => change(e.target.value)}>
        <option value="">Aucun produit</option>
        {/* Keep showing a product that was archived since it was assigned */}
        {current && !options.includes(current) && <option value={current.id}>{current.name} (inactif)</option>}
        {options.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {error && <div role="alert" style={{ color: "var(--neg)", fontSize: 12, marginTop: 4 }}>{error}</div>}
    </>
  )
}

const CLIENT_STATUS = {
  actif:   { cls: "actif",   label: "Actif" },
  archive: { cls: "archive", label: "Archivé" },
}
/** The client's status as a tag; anything else is still awaiting KYC. */
const ClientStatus = ({ status }) => {
  const s = CLIENT_STATUS[status] ?? { cls: "attente", label: "En attente" }
  return <span className={"tag " + s.cls}>{s.label}</span>
}

const DAY = 86_400_000
const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."]
const shortDate = (ts) => new Date(ts).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })

/**
 * Onboarding steps for the drawer's "Suivi" list: label, done (true/false,
 * null while loading) and a detail line when known.
 */
function followUp(client, images, activity) {
  const first = activity?.firstDeposit
  return [
    ["Numéro de pièce renseigné", !!client.idNumber, client.idNumber || "À saisir dans Modifier"],
    ["Photos de la pièce", images ? !!(images.front && images.back) : null,
      images ? (images.front && images.back ? "Recto et verso" : images.front ? "Verso manquant" : "Recto et verso manquants") : ""],
    ["Identité vérifiée", client.status === "actif", client.status === "actif" ? "Par un superviseur" : "En attente d'un superviseur"],
    ["Produit attribué", !!client.productId, client.productId ? "" : "Depuis Modifier ou Changer de produit"],
    ["Premier dépôt", client.txCount > 0, first ? `${fmt(first.amount)} FCFA · ${shortDate(first.timestamp)}` : client.txCount > 0 ? "" : "À la première visite de l'agent"],
  ]
}

/**
 * 12 weeks of deposits, Monday to Sunday, in the dashboard heatmap's shades.
 * Days without a deposit stay grey; today is outlined.
 */
function Regularity({ days }) {
  const today = new Date(); today.setUTCHours(0, 0, 0, 0)
  const weekday = (today.getUTCDay() + 6) % 7
  const start = today.getTime() - (weekday + 7 * 11) * DAY
  const values = Object.values(days)
  const max = Math.max(1, ...values)
  const level = (v) => !v ? "" : v <= max * 0.25 ? "l1" : v <= max * 0.5 ? "l2" : v <= max * 0.8 ? "l3" : "l4"
  const weeks = Array.from({ length: 12 }, (_, w) => Array.from({ length: 7 }, (_, d) => {
    const t = start + (w * 7 + d) * DAY
    const key = new Date(t).toISOString().slice(0, 10)
    return { t, key, v: days[key] ?? 0, future: t > today.getTime(), today: t === today.getTime() }
  }))
  const active = weeks.flat().filter((c) => !c.future && c.v > 0).length
  const elapsed = weeks.flat().filter((c) => !c.future).length
  const perWeek = (active / elapsed) * 7
  const lastGap = (() => {
    // Last weekday (Mon–Sat) without a deposit, if the client deposits at all
    if (!active) return null
    for (const c of weeks.flat().filter((c) => !c.future && !c.today).reverse()) {
      if (new Date(c.t).getUTCDay() !== 0 && !c.v) return c.t
    }
    return null
  })()
  return (
    <section className="drawer-section" aria-labelledby="cd-reg">
      <div className="cd-sec"><span id="cd-reg">Régularité</span>
        <small>{active ? `${perWeek.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} jour${perWeek >= 2 ? "s" : ""} de dépôt par semaine` : "aucun dépôt sur 12 semaines"}</small>
      </div>
      <div className="cd-reg" role="img" aria-label={`${active} jours avec dépôt sur les 12 dernières semaines`}>
        <div className="cd-regd" aria-hidden="true"><span>L</span><span/><span>M</span><span/><span>V</span><span/><span>D</span></div>
        <div className="cd-regw">
          {weeks.map((w, i) => (
            <div key={i}>{w.map((c) => (
              <i key={c.key} className={(c.future ? "fu" : level(c.v)) + (c.today ? " td" : "")}
                title={c.future ? undefined : `${shortDate(c.t)} · ${c.v ? fmt(c.v) + " FCFA" : "aucun dépôt"}`}/>
            ))}</div>
          ))}
        </div>
      </div>
      <div className="cd-regm" aria-hidden="true"><span/>{weeks.map((w, i) => {
        const d = new Date(w[0].t)
        return <span key={i}>{i === 0 || d.getUTCDate() <= 7 ? MONTHS[d.getUTCMonth()] : ""}</span>
      })}</div>
      <div className="cd-leg">
        <span>{lastGap ? `Dernière absence : ${shortDate(lastGap)}` : active ? "Aucune absence en semaine" : ""}</span>
        Moins<i/><i className="l1"/><i className="l2"/><i className="l3"/><i className="l4"/>Plus
      </div>
    </section>
  )
}

/**
 * Client detail drawer, as in the design: photo or initials with name and
 * phone, actions on the same line (call, edit, change product, close), the
 * balance in large figures with status and product, three small figures, the
 * properties, the place, the ID photos, the deposit calendar, the onboarding
 * follow-up and the latest movements. Deposits and withdrawals are recorded
 * on the TPE.
 */
function ClientDrawer({ client, onClose, onEdit }) {
  const me = useQuery(api.users.me)
  const { go } = useNav()
  const history = useQuery(api.admin.customerHistory, client ? { customerId: client.id } : "skip")
  const images = useQuery(api.customers.idImages, client ? { customerId: client.id } : "skip")
  const activity = useQuery(api.admin.customerActivity, client ? { customerId: client.id } : "skip")
  const catalogue = useQuery(api.portfolio.listProducts)
  const [productOpen, setProductOpen] = useState(false)
  const ref = useDialog(onClose, !!client)
  if (!client) return null
  const p = client.profile ?? {}
  const steps = followUp(client, images, activity)
  const done = steps.filter(([, ok]) => ok).length
  const product = catalogue?.products.find(x => x.id === client.productId)
  const activityText = [p.activityType && ACTIVITY[p.activityType], p.activity].filter(Boolean).join(" · ")
  const age = p.birthYear ? new Date().getFullYear() - p.birthYear : null
  return (
    <>
      <div className="drawer-scrim" onClick={onClose}/>
      <aside className="drawer cd" role="dialog" aria-modal="true" aria-label={`Client ${client.name}`} ref={ref} tabIndex={-1}>
        <div className="drawer-head">
          <div className="avatar cd-av">{initials(client.name)}</div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="cd-name">{client.name}</div>
            <div className="cd-phone">{fmtPhone(client.phone)}</div>
          </div>
          <div className="cd-acts">
            {client.phone && (
              <a className="ib pri" href={`tel:${client.phone}`} title="Appeler" aria-label={`Appeler ${fmtPhone(client.phone)}`}><I.Phone size={16}/></a>
            )}
            {me?.can?.editCustomers && (
              <button className="ib" onClick={() => onEdit(client)} title="Modifier" aria-label="Modifier le client"><I.Edit size={16}/></button>
            )}
            {me?.can?.managePortfolio && (
              <button className="ib" onClick={() => setProductOpen(o => !o)} title="Changer de produit" aria-label="Changer de produit" aria-expanded={productOpen}><I.Sync size={16}/></button>
            )}
            <i className="vr" aria-hidden="true"/>
            <button className="ib ghost" onClick={onClose} aria-label="Fermer"><I.X size={16}/></button>
          </div>
        </div>

        <div className="drawer-body">
          <div>
            <div className="cd-bal"><b>{fmt(client.balance)}</b><span>FCFA</span></div>
            <div className="cd-tags">
              <ClientStatus status={client.status} />
              {product && <span className="tag n">{product.name}</span>}
            </div>
            {productOpen && <div className="cd-product"><ProductField client={client} /></div>}
          </div>

          <div className="cd-mini">
            <div><b>{client.monthlyAvg ? "+" + fmt(client.monthlyAvg) : "0"}</b><span>dépôts ce mois</span></div>
            <div><b>{client.txCount}</b><span>mouvements</span></div>
            <div><b>{p.commitmentAmount ? fmt(p.commitmentAmount) : "—"}</b><span>dépôt habituel</span></div>
          </div>

          <dl className="cd-kv">
            <dt>Agent référent</dt><dd>{client.agent}</dd>
            <dt>Pièce d'identité</dt><dd className={client.idNumber ? "mono" : "cell-sub"}>{client.idNumber || "Non renseignée"}</dd>
            <dt>Activité</dt><dd className={activityText ? undefined : "cell-sub"}>{activityText || "Non renseignée"}</dd>
            {(p.gender || age) && <><dt>Profil</dt><dd>{[p.gender && GENDER[p.gender], age && `${age} ans`, p.maritalStatus && MARITAL[p.maritalStatus], p.children ? `${p.children} enfant${p.children > 1 ? "s" : ""}` : null].filter(Boolean).join(" · ")}</dd></>}
            <dt>Client depuis</dt><dd>{new Date(client.joined).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}</dd>
          </dl>

          <section className="drawer-section" aria-labelledby="cd-lieu">
            <div className="cd-sec"><span id="cd-lieu">Lieu</span></div>
            <div className="cd-loc">
              <div className="cd-loc-ic" aria-hidden="true"><I.Pin size={20}/></div>
              <div className="cd-loc-t">
                <b className={p.address ? undefined : "cell-sub"}>{p.address || "Lieu non renseigné"}</b>
                {p.landmarks && <span>{p.landmarks}</span>}
                <span className="cd-loc-m">{client.lastTx ? `Dernier passage ${relTime(client.lastTx)}` : "Aucun passage enregistré"}</span>
              </div>
            </div>
          </section>

          <section className="drawer-section cd-photos" aria-labelledby="cd-photos">
            <div className="cd-sec"><span id="cd-photos">Photos de la pièce</span><small>portrait et lieu : sur le TPE</small></div>
            <IdDocument customerId={client.id} />
          </section>

          {activity && <Regularity days={activity.days} />}

          <section className="drawer-section" aria-labelledby="cd-suivi">
            <div className="cd-sec"><span id="cd-suivi">Suivi</span><small>{done} / {steps.length}</small>
              <div className="cd-ckbar" aria-hidden="true"><i style={{ width: `${(done / steps.length) * 100}%` }}/></div>
            </div>
            <ul className="cd-ck">
              {steps.map(([label, ok, detail]) => (
                <li key={label} className={ok ? "on" : ""}>
                  <i aria-hidden="true">{ok ? <I.Check size={13} strokeWidth={2.6}/> : null}</i>
                  <div><b>{label}</b>{detail && <span>{detail}</span>}</div>
                  <span className="sr-only">{ok ? "fait" : ok === null ? "chargement" : "à faire"}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="drawer-section" aria-labelledby="cd-hist">
            <div className="cd-sec"><span id="cd-hist">Historique</span>
              {client.txCount > 0 && <button className="cd-link" onClick={() => go("tx", { q: client.name })}>Voir tout · {client.txCount}</button>}
            </div>
            {history === undefined && <TableSkeleton rows={3} label="Chargement de l'historique…" />}
            {history && history.length === 0 && <div className="cell-sub" style={{ padding: "6px 0" }}>Aucun mouvement</div>}
            <ol className="cd-tl">
              {(history ?? []).map((t) => (
                <li key={t.id}>
                  <i className={t.status === "annulée" ? "" : t.type === "in" ? "ok" : "out"} aria-hidden="true"/>
                  <span>{t.label} · {t.agent}{t.status === "annulée" ? " (annulé)" : ""}<small>{fmtDateTime(t.timestamp)}</small></span>
                  <em className={t.type === "in" ? "vin" : "vout"}>{t.type === "in" ? "+" : "−"}{fmt(t.amount)}</em>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </aside>
    </>
  )
}

const STATUS_LABEL = { actif: "Actif", attente: "KYC en attente", archive: "Archivé" }
const SORT_LABEL = { name: "triés par nom", village: "triés par village", branch: "triés par agence", balance: "triés par solde", monthlyAvg: "triés par dépôts du mois", txCount: "triés par mouvements", agent: "triés par agent", status: "triés par statut" }

/** Client list with status and agent filters, sorting, search, table/card views and the detail drawer. */
export default function ClientsPage({ intent }) {
  const [q, setQ] = useState(intent?.q ?? "")
  const [seg, setSeg] = useState("tous")
  const [sortBy, setSortBy] = useState("balance")
  const [sortDir, setSortDir] = useState("desc")
  const [agent, setAgent] = useState("tous")
  const [view, setView] = useState("table")
  const [selected, setSelected] = useState(new Set())
  const [openClient, setOpenClient] = useState(intent?.clientId ? { id: intent.clientId } : null)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState(null)
  const me = useQuery(api.users.me)

  const rows = useQuery(api.admin.listCustomers)
  const CLIENTS = rows ?? []

  const agents = useMemo(() => ["tous", ...Array.from(new Set(CLIENTS.map(c => c.agent)))], [rows])

  const filtered = useMemo(() => {
    let r = CLIENTS.filter(c => {
      if (seg !== "tous" && c.status !== seg) return false
      if (agent !== "tous" && c.agent !== agent) return false
      if (q && !c.name.toLowerCase().includes(q.toLowerCase()) && !c.phone.includes(q) && !c.village.toLowerCase().includes(q.toLowerCase())) return false
      return true
    })
    r.sort((a, b) => {
      const va = a[sortBy], vb = b[sortBy]
      const cmp = typeof va === "number" ? va - vb : String(va).localeCompare(String(vb), "fr")
      return sortDir === "asc" ? cmp : -cmp
    })
    return r
  }, [rows, q, seg, agent, sortBy, sortDir])

  const toggleSort = (col) => {
    if (sortBy === col) setSortDir(d => d === "asc" ? "desc" : "asc")
    else { setSortBy(col); setSortDir("desc") }
  }
  const sort = { sortBy, sortDir, onSort: toggleSort }

  const counts = {
    tous:    CLIENTS.length,
    actif:   CLIENTS.filter(c => c.status === "actif").length,
    attente: CLIENTS.filter(c => c.status === "attente").length,
    archive: CLIENTS.filter(c => c.status === "archive").length,
  }

  const toggle = (id) => {
    const n = new Set(selected)
    n.has(id) ? n.delete(id) : n.add(id)
    setSelected(n)
  }
  const paged = usePaged(filtered)
  const allOn = filtered.length > 0 && filtered.every(c => selected.has(c.id))
  const toggleAll = () => {
    if (allOn) setSelected(new Set())
    else setSelected(new Set(filtered.map(c => c.id)))
  }

  const sumBalance = CLIENTS.reduce((s, c) => s + c.balance, 0)
  const pct = (n) => counts.tous ? Math.round(n / counts.tous * 100) : 0
  const FILTERS = [
    { k: "tous",    label: "Tous",           value: counts.tous,    note: `${fmt(sumBalance)} FCFA d'épargne` },
    { k: "actif",   label: "Actifs",         value: counts.actif,   unit: `${pct(counts.actif)} %`, note: "comptes vérifiés", dot: "var(--pos)" },
    { k: "attente", label: "KYC en attente", value: counts.attente, note: "inscrits sur le terrain", dot: "var(--warn)" },
    { k: "archive", label: "Archivés",       value: counts.archive, note: "KYC rejeté", dot: "#b9b6ad" },
  ]
  const exportCsv = () => downloadCsv(`clients-${new Date().toISOString().slice(0, 10)}.csv`,
    ["Nom", "Téléphone", "Village", "Agence", "Solde (FCFA)", "Ce mois (FCFA)", "Mouvements", "Agent", "Statut"],
    filtered.map(c => [c.name, c.phone, c.village, c.branch, c.balance, c.monthlyAvg, c.txCount, c.agent, STATUS_LABEL[c.status] ?? c.status]))

  return (
    <div className="clients-page">
      <PageHeader crumbs={["Clients"]} title="Clients"
        sub={rows ? `${counts.tous} client${counts.tous > 1 ? "s" : ""} · ${fmt(sumBalance)} FCFA d'épargne` : undefined}>
        <button className="btn" onClick={exportCsv} disabled={!filtered.length}><I.Export size={14}/>Exporter</button>
        <ImportButton kind="customers" />
        {me?.can?.editCustomers && (
          <button className="btn primary" onClick={() => setCreating(true)}><I.Plus size={14}/>Nouveau client</button>
        )}
      </PageHeader>

      {rows === undefined ? <KpiSkeleton /> : <FilterCards items={FILTERS} value={seg} onChange={setSeg} label="Filtrer par statut" />}

      <div className="card" style={{ marginBottom: 14 }}>
        <TableHead title={`${filtered.length} client${filtered.length > 1 ? "s" : ""}`} sub={SORT_LABEL[sortBy]}>
          <SearchInput placeholder="Nom, téléphone, village…" value={q} onChange={e => setQ(e.target.value)} />
          <select className="filter-select" value={agent} onChange={e => setAgent(e.target.value)} aria-label="Agent">
            {agents.map(a => <option key={a} value={a}>{a === "tous" ? "Agent : tous" : a}</option>)}
          </select>
          <div className="seg">
            <button aria-pressed={view === "table"} className={view === "table" ? "on" : ""} onClick={() => setView("table")}>Tableau</button>
            <button aria-pressed={view === "cards"} className={view === "cards" ? "on" : ""} onClick={() => setView("cards")}>Cartes</button>
          </div>
        </TableHead>

        {selected.size > 0 && (
          <div className="bulk-bar">
            <strong>{selected.size}</strong> sélectionné{selected.size > 1 ? "s" : ""}
            <div style={{ flex: 1 }}/>
            <button className="btn sm"><I.Export size={12}/>Exporter</button>
            <button className="btn sm">Assigner agent</button>
            <button className="btn sm">Archiver</button>
            <button className="btn ghost sm" onClick={() => setSelected(new Set())}>Effacer</button>
          </div>
        )}

        {view === "table" ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 36 }}><input type="checkbox" checked={allOn} onChange={toggleAll} aria-label="Sélectionner tous les clients affichés" /></th>
                  <SortHead {...sort} col="name">Client</SortHead>
                  <SortHead {...sort} col="village">Village</SortHead>
                  <SortHead {...sort} col="branch">Agence</SortHead>
                  <SortHead {...sort} col="balance" align="right">Solde</SortHead>
                  <SortHead {...sort} col="monthlyAvg" align="right">Ce mois</SortHead>
                  <SortHead {...sort} col="txCount" align="right">Mvts</SortHead>
                  <SortHead {...sort} col="agent">Agent</SortHead>
                  <SortHead {...sort} col="status">Statut</SortHead>
                  <th style={{ width: 30 }}></th>
                </tr>
              </thead>
              <tbody>
                {paged.rows.map(c => (
                  <tr key={c.id} onClick={() => setOpenClient(c)} className={selected.has(c.id) ? "selected" : ""}>
                    <td onClick={e => e.stopPropagation()}>
                      <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} aria-label={`Sélectionner ${c.name}`} />
                    </td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <div className="avatar sm">{initials(c.name)}</div>
                        <div>
                          <div style={{ fontWeight: 550 }}>{c.name}</div>
                          <div className="cell-sub">{fmtPhone(c.phone)}</div>
                        </div>
                      </div>
                    </td>
                    <td>{c.village}</td>
                    <td><span className="chip">{c.branch}</span></td>
                    <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", fontWeight: 550 }}>
                      {fmt(c.balance)}<span className="cell-sub" style={{ marginLeft: 4 }}>FCFA</span>
                    </td>
                    <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", color: "var(--ink-2)" }}>
                      {fmt(c.monthlyAvg)}
                    </td>
                    <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", color: "var(--ink-2)" }}>{c.txCount}</td>
                    <td className="cell-sub">{c.agent}</td>
                    <td>
                      <ClientStatus status={c.status} />
                    </td>
                    <td><button className="btn ghost sm" style={{ padding: 4 }} aria-label={`Ouvrir la fiche de ${c.name}`} onClick={e => { e.stopPropagation(); setOpenClient(c) }}><I.Arrow size={12}/></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows === undefined && <TableSkeleton rows={6} label="Chargement des clients…" />}
            {rows !== undefined && filtered.length === 0 && (
              <div style={{ padding: 40, textAlign: "center", color: "var(--ink-3)", fontSize: 13 }}>
                Aucun client ne correspond aux filtres.
              </div>
            )}
            <Pager paged={paged} unit="clients" />
          </div>
        ) : (
          <div className="card-grid">
            {paged.rows.map(c => (
              <div key={c.id} className="client-card" {...pressable(() => setOpenClient(c), `Ouvrir la fiche de ${c.name}`)}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div className="avatar lg">{initials(c.name)}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{c.name}</div>
                    <div className="cell-sub">{fmtPhone(c.phone)}</div>
                  </div>
                  <ClientStatus status={c.status} />
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: 14, fontSize: 12 }}>
                  <div>
                    <div className="cell-sub">Solde</div>
                    <div style={{ fontWeight: 600, fontSize: 16, fontVariantNumeric: "tabular-nums" }}>{fmt(c.balance)} <span style={{ fontSize: 11, color: "var(--ink-3)" }}>FCFA</span></div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div className="cell-sub">Dernier mvt</div>
                    <div style={{ fontWeight: 550 }}>{relTime(c.lastTx)}</div>
                  </div>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: 12, fontSize: 11.5, color: "var(--ink-3)" }}>
                  <span>{c.village} · {c.agent}</span>
                  <span>{c.txCount} mvts</span>
                </div>
              </div>
            ))}
            <div style={{ gridColumn: "1 / -1" }}><Pager paged={paged} unit="clients" /></div>
          </div>
        )}
      </div>

      {/* Latest row, so edits made in the drawer show up in it */}
      {!editing && (
        <ClientDrawer client={openClient && ((rows ?? []).find(r => r.id === openClient.id) ?? (openClient.name ? openClient : null))}
          onClose={() => setOpenClient(null)} onEdit={setEditing} />
      )}
      {editing && <EditClientDialog client={(rows ?? []).find(r => r.id === editing.id) ?? editing} onClose={() => setEditing(null)} />}
      {creating && (
        <NewClientDialog onClose={() => setCreating(false)}
          onCreated={(id) => { setCreating(false); setSeg("tous"); setQ(""); setOpenClient({ id }) }}
          onOpenClient={(id) => { setCreating(false); setOpenClient({ id }) }} />
      )}
    </div>
  )
}
