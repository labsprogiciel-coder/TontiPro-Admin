import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { api } from '../../convex/_generated/api'
import { I } from '../icons'
import { errorMessage, fmt, fmtPhone } from '../components'
import { ACTIVITY, GENDER, MARITAL } from './ClientProfile'

const thisYear = new Date().getFullYear()
const COUNTRY = "+225"

/** Digits typed for a local number; a number typed with its own +code is kept whole. */
const phoneForServer = (s) => {
  const t = s.replace(/[\s.\-()]/g, "")
  return t.startsWith("+") || t.startsWith("00") ? t : COUNTRY + t
}
const digits = (s) => (s ?? "").replace(/\D/g, "").replace(/^(00)?225/, "")
const norm = (s) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim()

/**
 * Existing clients that look like the one being typed: same name, or a phone
 * number equal to it or one digit away.
 */
function closeMatches(clients, name, phone) {
  const n = norm(name)
  const p = digits(phone)
  if (n.length < 4 && p.length < 8) return []
  return clients.filter((c) => {
    if (n.length >= 4 && norm(c.name) === n) return true
    const q = digits(c.phone)
    if (p.length < 8 || q.length !== p.length) return false
    let diff = 0
    for (let i = 0; i < p.length && diff < 2; i++) if (p[i] !== q[i]) diff++
    return diff <= 1
  })
}

/** Native modal shell: Esc and the cross close it unless busy. */
function Modal({ title, labelId, wide, onClose, busy, children }) {
  const ref = useRef(null)
  useEffect(() => { ref.current?.showModal() }, [])
  const close = () => { if (!busy) onClose() }
  return (
    <dialog ref={ref} className={"modal cf" + (wide ? " wide" : "")} aria-labelledby={labelId}
      onCancel={(e) => { e.preventDefault(); close() }}>
      {children(close)}
      <span className="sr-only" id={labelId}>{title}</span>
    </dialog>
  )
}

function Field({ label, hint, error, changed, was, className, children }) {
  return (
    <label className={"cf-field" + (changed ? " chg" : "") + (className ? " " + className : "")}>
      <span className="cf-label">{label}{hint && <small>{hint}</small>}{changed && <em>modifié</em>}</span>
      {children}
      {was !== undefined && changed && <small className="cf-was">avant : {was || "vide"}</small>}
      {error && <small className="cf-err" role="alert">{error}</small>}
    </label>
  )
}

function Seg({ options, value, onChange, label }) {
  return (
    <div className="seg cf-seg" role="radiogroup" aria-label={label}>
      {options.map(([k, l]) => (
        <button type="button" key={k} role="radio" aria-checked={value === k} className={value === k ? "on" : ""}
          onClick={() => onChange(value === k ? "" : k)}>{l}</button>
      ))}
    </div>
  )
}

function PhoneInput({ value, onChange, disabled, id }) {
  return (
    <div className={"input cf-phone" + (disabled ? " ro" : "")}>
      <span className="cf-pfx">{COUNTRY}</span>
      <input id={id} inputMode="tel" autoComplete="off" value={value} disabled={disabled}
        onChange={(e) => onChange(e.target.value)} placeholder="07 48 21 90 36"/>
    </div>
  )
}

function ProductCards({ products, value, onChange }) {
  return (
    <div className="cf-products" role="radiogroup" aria-label="Produit">
      {products.map((p) => (
        <button type="button" key={p.id} role="radio" aria-checked={value === p.id}
          className={"cf-product" + (value === p.id ? " on" : "")} onClick={() => onChange(value === p.id ? "" : p.id)}>
          <i aria-hidden="true"/>
          <span><b>{p.name}</b>{p.summary && <span>{p.summary}</span>}</span>
          <em>{p.clients} client{p.clients > 1 ? "s" : ""}</em>
        </button>
      ))}
    </div>
  )
}

/** Active products offered in the caller's branch, for portfolio managers; null otherwise. */
function useBranchProducts(me) {
  const catalogue = useQuery(api.portfolio.listProducts, me?.can?.managePortfolio ? {} : "skip")
  return useMemo(() => {
    if (!me?.can?.managePortfolio || !catalogue) return null
    return catalogue.products.filter((p) => p.status === "actif" && p.branchIds.includes(me.branchId))
  }, [catalogue, me])
}

const STEPS = [
  ["Identité", "nom, téléphone, pièce"],
  ["Lieu", "où le trouver"],
  ["Compte", "produit, dépôt habituel"],
]

/**
 * "Nouveau client": a three-step dialog (identity, place, account) that
 * registers a prospect in the caller's branch (customers.createProspect). The
 * client starts in KYC en attente with the caller as referent; a supervisor
 * verifies the ID afterwards. Close matches among existing clients show as
 * soon as the name or phone is typed. `onCreated(id)` opens the new file.
 */
export function NewClientDialog({ onClose, onCreated, onOpenClient }) {
  const me = useQuery(api.users.me)
  const clients = useQuery(api.admin.listCustomers) ?? []
  const products = useBranchProducts(me)
  const create = useMutation(api.customers.createProspect)
  const setProduct = useMutation(api.portfolio.setCustomerProduct)

  const [step, setStep] = useState(0)
  const [f, setF] = useState({
    nom: "", prenoms: "", gender: "", birthYear: "", phone: "", activityType: "", activity: "",
    idNumber: "", address: "", landmarks: "", productId: "", commitment: "",
  })
  const [dismissed, setDismissed] = useState(new Set())
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState(null)
  const put = (k, v) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e)) }
  const set = (k) => (v) => put(k, typeof v === "string" ? v : v.target.value)
  const setNum = (k) => (e) => put(k, e.target.value.replace(/\D/g, ""))

  const fullName = [f.prenoms.trim(), f.nom.trim().toUpperCase()].filter(Boolean).join(" ")
  const matches = closeMatches(clients, fullName, f.phone).filter((c) => !dismissed.has(c.id))
  const age = f.birthYear && /^\d{4}$/.test(f.birthYear) ? thisYear - Number(f.birthYear) : null

  const check = (n) => {
    const e = {}
    if (n === 0) {
      if (!f.nom.trim()) e.nom = "Le nom est obligatoire."
      if (!f.prenoms.trim()) e.prenoms = "Les prénoms sont obligatoires."
      if (!/^\+?\d{8,15}$/.test(phoneForServer(f.phone).replace(/^00/, "+"))) e.phone = "8 à 10 chiffres, sans l'indicatif."
      if (f.birthYear && (!/^\d{4}$/.test(f.birthYear) || age < 15 || age > 110)) e.birthYear = `Entre ${thisYear - 110} et ${thisYear - 15}.`
      if (f.idNumber.trim().length > 50) e.idNumber = "50 caractères au plus."
    }
    if (n === 2 && f.commitment && !(Number(f.commitment) > 0)) e.commitment = "Un montant positif, ou laissez vide."
    setErrors(e)
    return Object.keys(e).length === 0
  }
  const next = () => { if (check(step)) setStep(step + 1) }

  const submit = async () => {
    if (!check(0) || !check(2)) return
    setBusy(true); setFailure(null)
    try {
      const metadata = {
        gender: f.gender || undefined,
        birthYear: f.birthYear ? Number(f.birthYear) : undefined,
        activityType: f.activityType || undefined,
        activity: f.activity.trim() || undefined,
        address: f.address.trim() || undefined,
        landmarks: f.landmarks.trim() || undefined,
        commitmentAmount: f.commitment ? Math.round(Number(f.commitment)) : undefined,
      }
      const id = await create({ fullName, phoneNumber: phoneForServer(f.phone), idNumber: f.idNumber.trim(), metadata })
      if (f.productId) {
        try { await setProduct({ customerId: id, productId: f.productId }) }
        catch { /* the client exists; the product can be set again from the client file */ }
      }
      onCreated?.(id)
    } catch (e) {
      setFailure(errorMessage(e))
      if (e?.data === "PHONE_TAKEN" || e?.data === "INVALID_PHONE") setStep(0)
      setBusy(false)
    }
  }

  const done = (i) => i === 0 ? (fullName || STEPS[0][1]) : i === 1 ? (f.address.trim() || "lieu non précisé") : STEPS[i][1]
  const product = products?.find((p) => p.id === f.productId)

  return (
    <Modal title="Nouveau client" labelId="nc-title" wide onClose={onClose} busy={busy}>
      {(close) => (
        <div className="cf-wiz">
          <aside className="cf-steps">
            <b className="cf-wt">Nouveau client</b>
            <ol>
              {STEPS.map(([t, sub], i) => (
                <li key={t} className={i < step ? "done" : i === step ? "cur" : ""} aria-current={i === step ? "step" : undefined}>
                  <i>{i < step ? <I.Check size={13} strokeWidth={2.4}/> : i + 1}</i>
                  <div><b>{t}</b><span>{i < step ? done(i) : sub}</span></div>
                </li>
              ))}
            </ol>
            <p className="cf-note">Le client est créé en <b>KYC en attente</b>. Il devient actif quand un superviseur a vérifié sa pièce, comme pour une inscription sur le terrain.</p>
          </aside>

          <div className="cf-main">
            <div className="cf-head">
              <div>
                <b>{STEPS[step][0]}</b>
                <span>{[
                  "Recopiez les informations telles qu'elles figurent sur la pièce.",
                  "Pour qu'un autre agent trouve le lieu sans aide.",
                  "Ce que le client épargne, et à quel rythme.",
                ][step]}</span>
              </div>
              <button type="button" className="btn ghost sm cf-x" onClick={close} aria-label="Fermer" disabled={busy}>✕</button>
            </div>

            <div className="cf-body">
              {step === 0 && <>
                <div className="cf-grid">
                  <Field label="Nom" error={errors.nom}>
                    <input className="input cf-caps" value={f.nom} onChange={set("nom")} autoFocus placeholder="OUÉDRAOGO"/>
                  </Field>
                  <Field label="Prénoms" error={errors.prenoms}>
                    <input className="input" value={f.prenoms} onChange={set("prenoms")} placeholder="Salimata"/>
                  </Field>
                  <Field label="Sexe"><Seg label="Sexe" options={Object.entries(GENDER)} value={f.gender} onChange={set("gender")}/></Field>
                  <Field label="Année de naissance" hint={age !== null && age >= 15 && age <= 110 ? `${age} ans` : "facultatif"} error={errors.birthYear}>
                    <input className="input" inputMode="numeric" maxLength={4} value={f.birthYear} onChange={setNum("birthYear")} placeholder="1988"/>
                  </Field>
                  <Field label="Téléphone" error={errors.phone}><PhoneInput value={f.phone} onChange={set("phone")}/></Field>
                  <Field label="Activité" hint="facultatif">
                    <select className="input" value={f.activityType} onChange={set("activityType")}>
                      <option value="">—</option>{Object.entries(ACTIVITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  </Field>
                  <Field label="Précision sur l'activité" hint="facultatif" className="span-2">
                    <input className="input" maxLength={120} value={f.activity} onChange={set("activity")} placeholder="Vente de légumes au marché"/>
                  </Field>
                </div>

                {matches.slice(0, 2).map((c) => (
                  <div key={c.id} className="cf-dup" role="status">
                    <I.Alert size={18}/>
                    <div>
                      <b>Un client proche existe déjà</b>
                      <span>{c.name} · {fmtPhone(c.phone)} · suivi par {c.agent}.</span>
                    </div>
                    {onOpenClient && <button type="button" className="btn sm" onClick={() => onOpenClient(c.id)}>Ouvrir sa fiche</button>}
                    <button type="button" className="btn ghost sm" onClick={() => setDismissed(new Set(dismissed).add(c.id))}>Ce n'est pas la même personne</button>
                  </div>
                ))}

                <div className="cf-sec">Pièce d'identité</div>
                <div className="cf-grid">
                  <Field label="Numéro" hint="facultatif, à compléter avant la vérification" error={errors.idNumber} className="span-2">
                    <input className="input mono" maxLength={50} value={f.idNumber} onChange={set("idNumber")} placeholder="CI1004872215"/>
                  </Field>
                </div>
                <p className="cf-help">Les photos recto et verso s'ajoutent depuis la fiche du client, une fois créé.</p>
              </>}

              {step === 1 && <>
                <div className="cf-grid">
                  <Field label="Quartier et lieu d'activité" className="span-2">
                    <input className="input" maxLength={200} value={f.address} onChange={set("address")} placeholder="Selmer · marché, étal n°31" autoFocus/>
                  </Field>
                  <Field label="Repères" hint="ce qu'on voit en arrivant" className="span-2">
                    <textarea className="input" rows={3} maxLength={200} value={f.landmarks} onChange={set("landmarks")}
                      placeholder="Allée des légumes, deuxième rangée après le vendeur de pagnes, parasol vert."/>
                  </Field>
                </div>
                <div className="cf-info">
                  <I.Phone size={16}/>
                  <span>Le portrait et la photo du lieu se prennent sur place, avec le TPE, et avec l'accord du client. Ils ne se prennent pas depuis le bureau.</span>
                </div>
              </>}

              {step === 2 && (
                <div className="cf-two">
                  <div className="cf-col">
                    <div className="cf-field">
                      <span className="cf-label">Agent référent</span>
                      <div className="input ro">{me?.name ?? "Vous"}<small>la personne qui crée le client</small></div>
                    </div>
                    {products && (
                      <div className="cf-field">
                        <span className="cf-label">Produit<small>facultatif</small></span>
                        {products.length ? <ProductCards products={products} value={f.productId} onChange={set("productId")}/>
                          : <div className="cf-help">Aucun produit actif dans cette agence.</div>}
                      </div>
                    )}
                    <Field label="Dépôt habituel" hint="FCFA par passage, facultatif" error={errors.commitment}>
                      <input className="input" inputMode="numeric" value={f.commitment} onChange={setNum("commitment")} placeholder="1 000"/>
                    </Field>
                  </div>
                  <div className="cf-col cf-sum">
                    <div className="cf-sum-h">Ce qui va se passer</div>
                    <ol className="cf-next">
                      <li><b>{fullName || "Le client"}</b> est créé en KYC en attente, rattaché à {me?.name ?? "vous"}.</li>
                      {product && <li>Il reçoit le produit <b>{product.name}</b>.</li>}
                      <li>Vous ajoutez les photos de la pièce depuis sa fiche.</li>
                      <li>Un superviseur vérifie la pièce : le compte devient actif.</li>
                    </ol>
                    {f.commitment > 0 && <p className="cf-help">Dépôt habituel : {fmt(Math.round(Number(f.commitment)))} FCFA. Il aide l'agent à repérer un passage manqué.</p>}
                  </div>
                </div>
              )}
            </div>

            {failure && <div className="cf-fail" role="alert">{failure}</div>}
            <div className="cf-foot">
              {step > 0 && <button type="button" className="btn" onClick={() => setStep(step - 1)} disabled={busy} style={{ marginRight: "auto" }}>Retour</button>}
              {step === 0 && <span className="cf-help" style={{ marginRight: "auto" }}>Nom, prénoms et téléphone sont obligatoires.</span>}
              <button type="button" className="btn" onClick={close} disabled={busy}>Annuler</button>
              {step < 2
                ? <button type="button" className="btn primary" onClick={next}>Continuer</button>
                : <button type="button" className="btn primary" onClick={submit} disabled={busy}>{busy ? "Création…" : "Créer le client"}</button>}
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}

const SECTIONS = [["id", "Identité"], ["contact", "Contact et profil"], ["lieu", "Lieu"], ["compte", "Compte"]]

/**
 * "Modifier un client": one page in four sections over the list. Changed
 * fields turn amber with their old value, each section tab counts its
 * changes, and the right column lists them all before saving. Only changed
 * fields are sent (customers.update). The phone, the ID number and the name
 * of a verified client need customers:edit_sensitive and are read-only
 * otherwise.
 */
export function EditClientDialog({ client, onClose }) {
  const me = useQuery(api.users.me)
  const products = useBranchProducts(me)
  const update = useMutation(api.customers.update)
  const setProduct = useMutation(api.portfolio.setCustomerProduct)
  const p = client.profile ?? {}
  const verified = client.status === "actif"
  const sensitive = !!me?.can?.editSensitive

  const initial = useMemo(() => ({
    name: client.name ?? "", phone: fmtPhone(client.phone).replace(/^\+225/, ""), idNumber: client.idNumber ?? "",
    gender: p.gender ?? "", birthYear: p.birthYear ? String(p.birthYear) : "", maritalStatus: p.maritalStatus ?? "",
    children: p.children === null || p.children === undefined ? "" : String(p.children), activityType: p.activityType ?? "", activity: p.activity ?? "",
    address: p.address ?? "", landmarks: p.landmarks ?? "", commitment: p.commitmentAmount ? String(p.commitmentAmount) : "",
    productId: client.productId ?? "",
  }), [client.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const [f, setF] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState(null)
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: typeof v === "string" ? v : v.target.value }))
  const setNum = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value.replace(/\D/g, "") }))
  const sectionRefs = useRef({})

  const LABEL = {
    name: "Nom complet", phone: "Téléphone", idNumber: "Numéro de pièce", gender: "Sexe", birthYear: "Année de naissance",
    maritalStatus: "Situation familiale", children: "Enfants", activityType: "Activité", activity: "Précision sur l'activité",
    address: "Quartier et lieu", landmarks: "Repères", commitment: "Dépôt habituel", productId: "Produit",
  }
  const SECTION_OF = {
    name: "id", idNumber: "id", phone: "contact", gender: "contact", birthYear: "contact", maritalStatus: "contact",
    children: "contact", activityType: "contact", activity: "contact", address: "lieu", landmarks: "lieu", commitment: "compte", productId: "compte",
  }
  const show = (k, v) => {
    if (!v) return ""
    if (k === "gender") return GENDER[v] ?? v
    if (k === "maritalStatus") return MARITAL[v] ?? v
    if (k === "activityType") return ACTIVITY[v] ?? v
    if (k === "phone") return fmtPhone(phoneForServer(v))
    if (k === "commitment") return `${fmt(Number(v))} FCFA`
    if (k === "productId") return products?.find((x) => x.id === v)?.name ?? "Produit actuel"
    return v
  }
  const trimEq = (a, b) => String(a ?? "").trim() === String(b ?? "").trim()
  const changed = Object.keys(LABEL).filter((k) => k === "phone" ? digits(f.phone) !== digits(initial.phone) : !trimEq(f[k], initial[k]))
  const ch = (k) => changed.includes(k)
  const count = (s) => changed.filter((k) => SECTION_OF[k] === s).length

  const lockName = verified && !sensitive
  const go = (id) => sectionRefs.current[id]?.scrollIntoView({ behavior: "smooth", block: "start" })

  const save = async () => {
    setBusy(true); setFailure(null)
    try {
      const args = { id: client.id }
      if (ch("name")) args.fullName = f.name
      if (ch("phone")) args.phoneNumber = phoneForServer(f.phone)
      if (ch("idNumber")) args.idNumber = f.idNumber
      const meta = {}
      for (const k of ["gender", "maritalStatus", "activityType"]) if (ch(k)) meta[k] = f[k]
      for (const k of ["activity", "address", "landmarks"]) if (ch(k)) meta[k] = f[k].trim()
      if (ch("birthYear")) meta.birthYear = f.birthYear ? Number(f.birthYear) : null
      if (ch("children")) meta.children = f.children === "" ? null : Number(f.children)
      // commitmentAmount can't be cleared on the server: an emptied field keeps the old amount
      if (ch("commitment") && f.commitment) meta.commitmentAmount = Math.round(Number(f.commitment))
      if (Object.keys(meta).length) args.metadata = meta
      if (Object.keys(args).length > 1) await update(args)
      if (ch("productId")) await setProduct({ customerId: client.id, productId: f.productId || null })
      onClose()
    } catch (e) {
      setFailure(errorMessage(e))
      setBusy(false)
    }
  }

  const since = new Date(client.joined).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })
  const sec = (id, title, sub, right) => (
    <div className="cf-ces" ref={(el) => { sectionRefs.current[id] = el }}>
      <b>{title}</b>{sub && <span>{sub}</span>}<div className="filter-spacer"/>{right}
    </div>
  )

  return (
    <Modal title={`Modifier ${client.name}`} labelId="ce-title" wide onClose={onClose} busy={busy}>
      {(close) => (
        <div className="cf-edit">
          <div className="cf-main">
            <div className="cf-head">
              <div className="avatar lg">{(client.name ?? "?").split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase()}</div>
              <div>
                <b>Modifier {client.name}</b>
                <span>{verified ? "Actif" : client.status === "archive" ? "Archivé" : "KYC en attente"} · client depuis le {since} · suivi par {client.agent}</span>
              </div>
              <button type="button" className="btn ghost sm cf-x" onClick={close} aria-label="Fermer" disabled={busy}>✕</button>
            </div>
            <nav className="cf-nav" aria-label="Sections">
              {SECTIONS.map(([id, l]) => (
                <button type="button" key={id} onClick={() => go(id)}>{l}{count(id) > 0 && <i>{count(id)}</i>}</button>
              ))}
            </nav>

            <div className="cf-body">
              {sec("id", "Identité", lockName ? <><I.Lock size={13}/>Vérifiée par un superviseur</> : null)}
              {lockName ? <>
                <div className="cf-ro">
                  <div><span>Nom complet</span><b>{client.name}</b></div>
                  <div><span>Pièce</span><b className="mono">{client.idNumber || "Non renseignée"}</b></div>
                </div>
                <p className="cf-help">Le nom et la pièce d'un client vérifié ne se modifient qu'avec le droit « données sensibles » (superviseur).</p>
              </> : (
                <div className="cf-grid">
                  <Field label="Nom complet" changed={ch("name")} was={initial.name}>
                    <input className="input" maxLength={200} value={f.name} onChange={set("name")}/>
                  </Field>
                  <Field label="Numéro de pièce" changed={ch("idNumber")} was={initial.idNumber}
                    hint={!sensitive ? "droit « données sensibles » requis" : undefined}>
                    <input className="input mono" maxLength={50} value={f.idNumber} onChange={set("idNumber")} disabled={!sensitive}/>
                  </Field>
                </div>
              )}

              {sec("contact", "Contact et profil")}
              <div className="cf-grid">
                <Field label="Téléphone" changed={ch("phone")} was={fmtPhone(client.phone)}
                  hint={!sensitive ? "droit « données sensibles » requis" : undefined}>
                  <PhoneInput value={f.phone} onChange={set("phone")} disabled={!sensitive}/>
                </Field>
                <Field label="Sexe" changed={ch("gender")} was={show("gender", initial.gender)}>
                  <Seg label="Sexe" options={Object.entries(GENDER)} value={f.gender} onChange={set("gender")}/>
                </Field>
                <Field label="Année de naissance" changed={ch("birthYear")} was={initial.birthYear}>
                  <input className="input" inputMode="numeric" maxLength={4} value={f.birthYear} onChange={setNum("birthYear")}/>
                </Field>
                <Field label="Situation familiale" changed={ch("maritalStatus")} was={show("maritalStatus", initial.maritalStatus)}>
                  <select className="input" value={f.maritalStatus} onChange={set("maritalStatus")}>
                    <option value="">—</option>{Object.entries(MARITAL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </Field>
                <Field label="Enfants" changed={ch("children")} was={initial.children}>
                  <input className="input" inputMode="numeric" maxLength={2} value={f.children} onChange={setNum("children")}/>
                </Field>
                <Field label="Activité" changed={ch("activityType")} was={show("activityType", initial.activityType)}>
                  <select className="input" value={f.activityType} onChange={set("activityType")}>
                    <option value="">—</option>{Object.entries(ACTIVITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </Field>
                <Field label="Précision sur l'activité" changed={ch("activity")} was={initial.activity} className="span-2">
                  <input className="input" maxLength={120} value={f.activity} onChange={set("activity")}/>
                </Field>
              </div>

              {sec("lieu", "Lieu", "les photos du lieu et le portrait se prennent sur le TPE")}
              <div className="cf-grid">
                <Field label="Quartier et lieu d'activité" changed={ch("address")} was={initial.address} className="span-2">
                  <input className="input" maxLength={200} value={f.address} onChange={set("address")}/>
                </Field>
                <Field label="Repères" changed={ch("landmarks")} was={initial.landmarks} className="span-2">
                  <textarea className="input" rows={2} maxLength={200} value={f.landmarks} onChange={set("landmarks")}/>
                </Field>
              </div>

              {sec("compte", "Compte")}
              <div className="cf-grid">
                <div className="cf-field">
                  <span className="cf-label">Agent référent</span>
                  <div className="input ro">{client.agent}</div>
                </div>
                <Field label="Dépôt habituel" hint="FCFA par passage" changed={ch("commitment")} was={show("commitment", initial.commitment)}>
                  <input className="input" inputMode="numeric" value={f.commitment} onChange={setNum("commitment")}/>
                </Field>
                {products && (
                  <Field label="Produit" changed={ch("productId")} was={show("productId", initial.productId)} className="span-2">
                    <select className="input" value={f.productId} onChange={set("productId")}>
                      <option value="">Aucun produit</option>
                      {initial.productId && !products.some((x) => x.id === initial.productId) && <option value={initial.productId}>Produit actuel (inactif)</option>}
                      {products.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  </Field>
                )}
              </div>
            </div>
          </div>

          <aside className="cf-side">
            <div className="cf-sum-h">Ce qui change</div>
            {changed.length === 0
              ? <p className="cf-help">Aucune modification pour l'instant.</p>
              : <div className="cf-diff">
                  {changed.map((k) => (
                    <div key={k}><span>{LABEL[k]}</span><s>{show(k, initial[k]) || "vide"}</s><b>{show(k, f[k]) || "vide"}</b></div>
                  ))}
                </div>}
            {ch("phone") && <div className="cf-info"><I.Phone size={16}/><span>Le nouveau numéro remplace l'ancien dès l'enregistrement. Vérifiez-le avec le client.</span></div>}
            {ch("commitment") && !f.commitment && <div className="cf-info"><I.Alert size={16}/><span>Le dépôt habituel ne peut pas être effacé : l'ancien montant est conservé.</span></div>}
            <div className="filter-spacer"/>
            {failure && <div className="cf-fail" role="alert">{failure}</div>}
            <div className="cf-foot">
              <button type="button" className="btn" onClick={close} disabled={busy}>Annuler</button>
              <button type="button" className="btn primary" onClick={save} disabled={busy || changed.length === 0}
                title={changed.length === 0 ? "Aucune modification" : undefined}>
                {busy ? "Enregistrement…" : changed.length ? `Enregistrer (${changed.length})` : "Enregistrer"}
              </button>
            </div>
          </aside>
        </div>
      )}
    </Modal>
  )
}
