import { useState } from 'react'
import { useQuery } from 'convex/react'
import { api } from '../../convex/_generated/api'
import { I } from '../icons'
import { MizoMark } from '../components/Brand'
import { PageHeader, Skel } from '../components'
import PermissionsMatrix from '../components/PermissionsMatrix'

const COUNTRIES = {
  BF: "Burkina Faso", BJ: "Bénin", CI: "Côte d'Ivoire", GW: "Guinée-Bissau",
  ML: "Mali", NE: "Niger", SN: "Sénégal", TG: "Togo",
}
const CURRENCIES = { XOF: "FCFA (XOF)", XAF: "FCFA (XAF)", EUR: "Euro (EUR)", USD: "Dollar (USD)" }

/** One setting: label and explanation on the left, value on the right. */
function Row({ label, sub, children }) {
  return (
    <div className="set-row">
      <div><b>{label}</b>{sub && <span>{sub}</span>}</div>
      <div className="set-val">{children}</div>
    </div>
  )
}

function Card({ title, sub, right, children, flush }) {
  return (
    <section className="card set-card">
      <div className="tc-head">
        <h2>{title}</h2>{sub && <span className="tc-sub">{sub}</span>}
        <div className="filter-spacer"/>{right}
      </div>
      <div className={flush ? undefined : "set-rows"}>{children}</div>
    </section>
  )
}

function Institution({ data }) {
  const branches = data?.branches ?? []
  const counted = data?.countsScope !== "none"
  return (
    <>
      <Card title="Institution" sub="Affichée sur les reçus, les exports et l'en-tête de l'application">
        {data === undefined ? <div style={{ padding: 24 }}><Skel w="60%"/></div> : !data ? (
          <p className="set-empty">Aucune institution n'est rattachée à votre agence.</p>
        ) : <>
          <Row label="Nom" sub="Imprimé sur les reçus des TPE"><span className="set-v">{data.name}</span></Row>
          <Row label="Numéro d'agrément" sub="Délivré par l'autorité de tutelle"><span className="set-v mono">{data.licenseNumber || "—"}</span></Row>
          <Row label="Pays"><span className="set-v">{COUNTRIES[data.country] ?? data.country}</span></Row>
          <Row label="Devise" sub="Utilisée pour tous les montants"><span className="set-v">{CURRENCIES[data.currency] ?? data.currency}</span></Row>
          <Row label="Logo">
            {data.logoUrl
              ? <img src={data.logoUrl} alt={`Logo ${data.name}`} className="set-logo"/>
              : <span className="set-v" style={{ display: "flex", alignItems: "center", gap: 10 }}><MizoMark size={36}/><span className="cell-sub">Logo Mizo par défaut</span></span>}
          </Row>
          <p className="set-note"><I.Lock size={13}/>Ces informations se modifient à la création de l'institution ; la modification depuis cette page n'est pas encore disponible.</p>
        </>}
      </Card>

      <Card title="Agences" flush
        sub={data ? `${branches.length} agence${branches.length > 1 ? "s" : ""}${data.countsScope === "branch" ? " · chiffres de votre agence seulement" : ""}` : undefined}>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Agence</th><th>Code</th><th>Lieu</th>{counted && <><th className="num">Agents actifs</th><th className="num">Clients</th></>}</tr></thead>
            <tbody>
              {branches.map(b => (
                <tr key={b.id}>
                  <td><b style={{ fontWeight: 550 }}>{b.name}</b>{b.mine && <span className="tag" style={{ marginLeft: 8 }}>Votre agence</span>}</td>
                  <td className="mono cell-sub">{b.code}</td>
                  <td>{b.location}</td>
                  {counted && <><td className="num">{b.agents ?? "—"}</td><td className="num">{b.clients ?? "—"}</td></>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  )
}

function Roles({ data }) {
  const counts = data?.roleCounts
  return (
    <>
      <Card title="Rôles et permissions" flush
        sub={`4 rôles${counts && data.countsScope === "branch" ? " · membres de votre agence" : ""}`}>
        <PermissionsMatrix counts={counts}/>
        <div className="pm-leg">
          <span><span className="pm-yes"><I.Check size={12} strokeWidth={2.4}/></span>Autorisé</span>
          <span><span className="pm-no">—</span>Non autorisé</span>
          <span className="cell-sub">Les rôles s'attribuent depuis Agents et terminaux.</span>
        </div>
      </Card>
      <div className="set-two">
        <Card title="Règles toujours appliquées" sub="quel que soit le rôle">
          <ul className="set-rules">
            <li><I.Lock size={16}/><span><b>Quatre yeux</b>Celui qui demande un décaissement ne peut pas l'approuver lui-même.</span></li>
            <li><I.Lock size={16}/><span><b>Une clôture par jour</b>La caisse d'un agent ne se compte qu'une fois par jour.</span></li>
            <li><I.Lock size={16}/><span><b>Vérifié par le serveur</b>Chaque action vérifie le droit de la personne, même si le bouton est affiché.</span></li>
          </ul>
        </Card>
        <Card title="Modifier un rôle" sub="pas encore depuis cette page">
          <ul className="set-rules">
            <li><I.Settings size={16}/><span><b>Rôles fixes pour l'instant</b>Les quatre rôles et leurs droits sont définis dans l'application. Les changer demande une mise à jour.</span></li>
            <li><I.Users size={16}/><span><b>Attribuer un rôle</b>Depuis la fiche d'un membre, dans Agents et terminaux.</span></li>
          </ul>
        </Card>
      </div>
    </>
  )
}

const SECTIONS = [
  { k: "institution", label: "Institution", icon: <I.Pin/> },
  { k: "roles", label: "Rôles et permissions", icon: <I.Users/> },
]

/**
 * Paramètres: the institution and its branches as saved, and what each role
 * may do. Read-only for now: there is no mutation to edit the institution or
 * the role definitions yet.
 */
export default function SettingsPage({ intent }) {
  const [section, setSection] = useState(intent?.tab === "roles" ? "roles" : "institution")
  const data = useQuery(api.admin.institution)
  const current = SECTIONS.find(s => s.k === section)
  return (
    <div className="settings-page">
      <PageHeader crumbs={section === "roles" ? ["Paramètres", current.label] : ["Paramètres"]} title="Paramètres"
        sub={data ? `${data.name} · réglages de l'institution` : undefined}/>
      <div className="settings-grid">
        <nav className="settings-nav" aria-label="Sections des paramètres">
          {SECTIONS.map(s => (
            <button key={s.k} aria-current={section === s.k ? "page" : undefined} className={"settings-nav-item " + (section === s.k ? "on" : "")} onClick={() => setSection(s.k)}>
              {s.icon}<span>{s.label}</span>
            </button>
          ))}
        </nav>
        <div className="set-main">
          {section === "institution" ? <Institution data={data}/> : <Roles data={data}/>}
        </div>
      </div>
    </div>
  )
}
