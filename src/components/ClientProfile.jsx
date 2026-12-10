
// Labels for the values stored in customers.metadata (convex/customers.ts)
export const GENDER = { F: "Femme", M: "Homme" }
export const MARITAL = {
  celibataire: "Célibataire", marie: "Marié(e)", union: "Union libre",
  divorce: "Divorcé(e)", veuf: "Veuf / veuve",
}
export const ACTIVITY = {
  commerce: "Commerce / boutique", restauration: "Restauration", agriculture: "Agriculture",
  elevage: "Élevage", artisanat: "Artisanat", transport: "Transport", services: "Services",
  salarie: "Salarié(e)", autre: "Autre",
}

const thisYear = new Date().getFullYear()
const Missing = () => <span className="cell-sub">Non renseigné</span>

/** Read-only value for a profile field. */
function ProfileValue({ field, p }) {
  switch (field) {
    case "gender": return p.gender ? GENDER[p.gender] : <Missing/>
    case "age": return p.birthYear ? `${thisYear - p.birthYear} ans (né·e en ${p.birthYear})` : <Missing/>
    case "maritalStatus": return p.maritalStatus ? MARITAL[p.maritalStatus] : <Missing/>
    case "children": return p.children === null ? <Missing/> : p.children === 0 ? "Aucun" : `${p.children} enfant${p.children > 1 ? "s" : ""}`
    case "activity": return p.activityType || p.activity
      ? [p.activityType && ACTIVITY[p.activityType], p.activity].filter(Boolean).join(" · ")
      : <Missing/>
    case "address": return p.address || <Missing/>
    case "landmarks": return p.landmarks || <Missing/>
    default: return null
  }
}

const FIELDS = [
  ["gender", "Sexe"], ["age", "Âge"], ["maritalStatus", "Situation familiale"], ["children", "Enfants"],
  ["activity", "Activité", true], ["address", "Quartier et lieu", true], ["landmarks", "Repères", true],
]

/**
 * The client's personal profile (sex, age, family, activity, address and
 * landmarks) in the client drawer, read-only. Changes go through the
 * "Modifier un client" dialog (ClientForms.jsx).
 */
export default function ClientProfile({ client }) {
  const p = client.profile ?? {}
  return (
    <section className="drawer-section" aria-labelledby="client-profile-title">
      <div id="client-profile-title" className="card-title" style={{ marginBottom: 8 }}>Profil</div>
      <dl className="field-grid">
        {FIELDS.map(([k, label, wide]) => (
          <div key={k} className={wide ? "span-2" : undefined}><dt>{label}</dt><dd><ProfileValue field={k} p={p}/></dd></div>
        ))}
      </dl>
    </section>
  )
}
