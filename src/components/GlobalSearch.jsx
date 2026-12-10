import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from 'convex/react'
import { api } from '../../convex/_generated/api'
import { I } from '../icons'
import { canOpenPage } from '../access'
import { useNav } from '../nav'
import { fmt, initials } from '../components'

const PAGES = [
  ["dashboard", "Tableau de bord"], ["clients", "Clients"], ["tx", "Transactions"], ["objectifs", "Objectifs"],
  ["produits", "Produits"], ["reconciliation", "Réconciliation"], ["agents", "Agents et terminaux"], ["settings", "Paramètres"],
]
const MAX = 6

/** Lower case, without accents, for matching "Kouamé" with "kouame". */
const norm = (s) => (s ?? "").toString().normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()

/**
 * Header search (⌘K / Ctrl K): clients, staff, terminals and pages the
 * signed-in user can open. Choosing a result opens its page on that record.
 */
export default function GlobalSearch() {
  const { go, can } = useNav()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen(o => !o) }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)
  return (
    <>
      <button type="button" className="gs-pill" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-keyshortcuts="Meta+K Control+K">
        <I.Search size={16} />
        <span className="gs-ph">Rechercher un client, un agent, un TPE…</span>
        <kbd>{mac ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      {open && <SearchDialog go={go} can={can} onClose={() => setOpen(false)} />}
    </>
  )
}

function SearchDialog({ go, can, onClose }) {
  const ref = useRef(null)
  const [q, setQ] = useState("")
  const [cur, setCur] = useState(0)
  const staff = canOpenPage("agents", can)
  const clients = useQuery(api.admin.listCustomers, can.audit ? {} : "skip")
  const agents = useQuery(api.admin.listAgents, staff ? {} : "skip")
  const devices = useQuery(api.admin.listDevices, staff ? {} : "skip")

  useEffect(() => { ref.current?.showModal() }, [])

  const groups = useMemo(() => {
    const n = norm(q.trim())
    const has = (...xs) => !n || xs.some(x => norm(x).includes(n))
    const out = []
    if (n && clients) out.push(["Clients", clients.filter(c => has(c.name, c.phone, c.village, c.idNumber)).slice(0, MAX).map(c => ({
      key: "c" + c.id, icon: <span className="gs-av">{initials(c.name)}</span>, title: c.name,
      sub: `${c.phone} · ${fmt(c.balance)} FCFA · ${c.agent}`, run: () => go("clients", { clientId: c.id }),
    }))])
    if (n && agents) out.push(["Agents", agents.filter(a => has(a.name, a.phone, a.device?.serial)).slice(0, MAX).map(a => ({
      key: "a" + a.id, icon: <span className="gs-av">{initials(a.name)}</span>, title: a.name,
      sub: [a.role, a.branch, a.device?.serial].filter(Boolean).join(" · "), run: () => go("agents", { staffId: a.id }),
    }))])
    if (n && devices) out.push(["Terminaux", devices.filter(d => has(d.serial, d.model, ...(d.agents ?? []).map(a => a.name))).slice(0, MAX).map(d => ({
      key: "d" + d.serial, icon: <span className="gs-av"><I.Phone size={15} /></span>, title: d.serial,
      sub: [d.model, (d.agents ?? []).map(a => a.name).join(", ") || "Non affecté"].filter(Boolean).join(" · "),
      run: () => go("agents", { tab: "tpe", q: d.serial }),
    }))])
    out.push(["Pages", PAGES.filter(([k, l]) => canOpenPage(k, can) && has(l)).map(([k, l]) => ({
      key: "p" + k, icon: <span className="gs-av"><I.Arrow size={14} /></span>, title: l, sub: "Ouvrir la page", run: () => go(k),
    }))])
    return out.filter(([, items]) => items.length)
  }, [q, clients, agents, devices, can, go])
  const flat = groups.flatMap(([, items]) => items)
  const loading = q.trim() && ((can.audit && clients === undefined) || (staff && (agents === undefined || devices === undefined)))
  useEffect(() => { setCur(0) }, [q])

  const choose = (item) => { onClose(); item.run() }
  const onKeyDown = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setCur(c => Math.min(flat.length - 1, c + 1)) }
    else if (e.key === "ArrowUp") { e.preventDefault(); setCur(c => Math.max(0, c - 1)) }
    else if (e.key === "Enter" && flat[cur]) { e.preventDefault(); choose(flat[cur]) }
  }
  let i = -1
  return (
    <dialog ref={ref} className="gs-dialog" aria-label="Recherche" onClose={onClose}
      onClick={e => { if (e.target === ref.current) ref.current.close() }}>
      <div className="gs-input">
        <I.Search size={18} />
        <input autoFocus value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKeyDown}
          placeholder="Nom, téléphone, numéro de TPE, page…" aria-label="Rechercher"
          role="combobox" aria-expanded="true" aria-controls="gs-list" aria-activedescendant={flat[cur] ? "gs-" + flat[cur].key : undefined} />
        <kbd>Échap</kbd>
      </div>
      <div className="gs-list" id="gs-list" role="listbox" aria-label="Résultats">
        {groups.map(([label, items]) => (
          <div key={label} role="group" aria-label={label}>
            <div className="gs-group">{label}</div>
            {items.map(item => {
              i += 1
              const idx = i
              return (
                <div key={item.key} id={"gs-" + item.key} role="option" aria-selected={idx === cur}
                  className={"gs-item" + (idx === cur ? " on" : "")} onMouseMove={() => setCur(idx)} onClick={() => choose(item)}>
                  {item.icon}<span className="gs-t"><b>{item.title}</b><span>{item.sub}</span></span>
                </div>
              )
            })}
          </div>
        ))}
        {loading && <div className="gs-empty">Recherche…</div>}
        {!loading && q.trim() && flat.length === 0 && <div className="gs-empty">Aucun résultat pour « {q.trim()} »</div>}
      </div>
    </dialog>
  )
}
