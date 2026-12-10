import { I } from '../icons'

// The roles defined in convex/authz.ts, in the order of the columns
export const ROLES = [
  ["field_agent", "Agent terrain"],
  ["supervisor", "Superviseur"],
  ["accountant", "Comptable"],
  ["it_admin", "Admin IT"],
]

// One row per action, with the permission behind it and which roles have it.
// Mirrors defineRoles() in convex/authz.ts (supervisor includes field_agent).
const GROUPS = [
  ["Clients", [
    ["Inscrire un client",                       "customers:create_prospect", [1, 1, 0, 0]],
    ["Modifier profil, lieu et dépôt habituel",  "customers:create_prospect", [1, 1, 0, 0]],
    ["Vérifier l'identité (KYC)",                "customers:verify_identity", [0, 1, 1, 0]],
    ["Changer téléphone, pièce ou nom vérifié",  "customers:edit_sensitive",  [0, 1, 0, 0]],
    ["Voir clients et mouvements de l'agence",   "transactions:audit",        [0, 1, 1, 0]],
  ]],
  ["Argent", [
    ["Encaisser un dépôt (TPE)",                 "transactions:collect",      [1, 1, 0, 0]],
    ["Payer un retrait (TPE)",                   "transactions:withdraw",     [1, 1, 0, 0]],
    ["Demander un décaissement",                 "disbursements:request",     [1, 1, 0, 0]],
    ["Approuver un décaissement",                "disbursements:approve",     [0, 1, 0, 0]],
    ["Exécuter un décaissement",                 "disbursements:execute",     [0, 0, 1, 0]],
    ["Annuler une transaction",                  "transactions:reverse",      [0, 1, 0, 0]],
    ["Compter et clôturer une caisse",           "reconciliation:liquidate",  [0, 0, 1, 0]],
  ]],
  ["Équipe et réglages", [
    ["Produits et objectifs d'épargne",          "portfolio:manage",          [0, 1, 1, 0]],
    ["Importer des données",                     "data:import",               [0, 1, 1, 1]],
    ["Gérer le personnel",                       "staff:manage",              [0, 0, 0, 1]],
    ["Lier un TPE à un agent",                   "devices:bind",              [0, 0, 0, 1]],
  ]],
]

/**
 * What each role may do: one column per role with its member count, one row
 * per action grouped as Clients, Argent, Équipe et réglages. Read-only: the
 * roles are defined in the code.
 */
export default function PermissionsMatrix({ counts }) {
  return (
    <div className="pm-wrap">
      <table className="pm">
        <thead>
          <tr>
            <th scope="col"><span className="sr-only">Action</span></th>
            {ROLES.map(([k, label]) => (
              <th key={k} scope="col">
                <b>{label}</b>
                {counts && <span>{counts[k] ?? 0} membre{(counts[k] ?? 0) > 1 ? "s" : ""}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {GROUPS.map(([group, rows]) => [
            <tr key={group} className="pm-group"><th scope="rowgroup" colSpan={ROLES.length + 1}>{group}</th></tr>,
            ...rows.map(([label, perm, vals]) => (
              <tr key={label}>
                <th scope="row" title={perm}>{label}</th>
                {vals.map((v, i) => (
                  <td key={i}>
                    {v
                      ? <span className="pm-yes" aria-label="Autorisé"><I.Check size={12} strokeWidth={2.4}/></span>
                      : <span className="pm-no" aria-label="Non autorisé">—</span>}
                  </td>
                ))}
              </tr>
            )),
          ])}
        </tbody>
      </table>
    </div>
  )
}
