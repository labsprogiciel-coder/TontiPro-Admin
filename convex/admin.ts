// convex/admin.ts — read models for the back-office dashboard
import { ConvexError, v } from "convex/values";
import { query, QueryCtx } from "./_generated/server";
import { Id } from "./_generated/dataModel";
import { authz } from "./authz";
import { agentsOfDevice, devicesByUser } from "./deviceAccess";
import { isWithdrawal, signedAmount } from "./transactions";
import { requireUser } from "./users";

const DAY = 86_400_000;
const MONTHS = ["Jan", "Fév", "Mar", "Avr", "Mai", "Jun", "Jul", "Aoû", "Sep", "Oct", "Nov", "Déc"];

/** The branch a read is limited to, or null for every branch. */
type Scope = Id<"branches"> | null;

/**
 * Customer and money reads are for the back office: they need
 * transactions:audit (supervisor, accountant) and cover the caller's branch
 * only. Anyone else (field agents, IT admins) gets FORBIDDEN.
 */
async function requireAuditor(ctx: QueryCtx): Promise<Id<"branches">> {
  const user = await requireUser(ctx);
  if (!(await authz.can(ctx, user._id, "transactions:audit"))) {
    throw new ConvexError("FORBIDDEN");
  }
  return user.branchId;
}

/**
 * The staff and TPE lists (Agents page): IT admins (staff:manage or
 * devices:bind) see every branch, auditors their own branch, others nothing.
 */
async function requireStaffViewer(ctx: QueryCtx): Promise<Scope> {
  const user = await requireUser(ctx);
  const [manage, bind, audit] = await Promise.all([
    authz.can(ctx, user._id, "staff:manage"),
    authz.can(ctx, user._id, "devices:bind"),
    authz.can(ctx, user._id, "transactions:audit"),
  ]);
  if (manage || bind) return null;
  if (audit) return user.branchId;
  throw new ConvexError("FORBIDDEN");
}

/** UTC timestamp of the first day of `now`'s month. */
function startOfMonth(now: number) {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

/** UTC timestamp of midnight on `now`'s day. */
function startOfDay(now: number) {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** Index rows by `_id` for lookups. */
function byId<T extends { _id: string }>(rows: T[]) {
  return new Map(rows.map((r) => [r._id as string, r]));
}

const CUSTOMER_STATUS = {
  verified: "actif",
  prospect: "attente",
  rejected: "archive",
} as const;

const ROLE_LABELS: Record<string, string> = {
  field_agent: "Agent terrain",
  supervisor: "Superviseur",
  accountant: "Comptable",
  it_admin: "Admin IT",
};

/**
 * Load the customers, users, branches, transactions and disbursements of one
 * branch (or of every branch for a null scope) for the read models below.
 */
async function loadAll(ctx: QueryCtx, scope: Scope) {
  if (scope === null) {
    const [customers, users, branches, transactions, disbursements] = await Promise.all([
      ctx.db.query("customers").collect(),
      ctx.db.query("users").collect(),
      ctx.db.query("branches").collect(),
      ctx.db.query("transactions").collect(),
      ctx.db.query("disbursements").collect(),
    ]);
    return { customers, users, branches, transactions, disbursements };
  }
  const [customers, users, branch, transactions, disbursements] = await Promise.all([
    ctx.db.query("customers").withIndex("by_branch", (q) => q.eq("branchId", scope)).collect(),
    ctx.db.query("users").filter((q) => q.eq(q.field("branchId"), scope)).collect(),
    ctx.db.get(scope),
    ctx.db.query("transactions").withIndex("by_branch", (q) => q.eq("branchId", scope)).collect(),
    ctx.db.query("disbursements").filter((q) => q.eq(q.field("branchId"), scope)).collect(),
  ]);
  return { customers, users, branches: branch ? [branch] : [], transactions, disbursements };
}

type Ledger = Awaited<ReturnType<typeof loadAll>>;

/**
 * Customer list rows with balance (deposits minus withdrawals), transaction count, this month's deposits, last activity, onboarding agent and branch.
 */
function customerRows(data: Ledger, now: number) {
  const users = byId(data.users);
  const branches = byId(data.branches);
  const monthStart = startOfMonth(now);

  return data.customers.map((c) => {
    const txs = data.transactions.filter(
      (t) => t.customerId === c._id && t.status === "completed",
    );
    const balance = txs.reduce((s, t) => s + signedAmount(t), 0);
    const lastTx = txs.reduce<number | null>(
      (m, t) => (m === null || t.timestamp > m ? t.timestamp : m),
      null,
    );
    const monthTotal = txs
      .filter((t) => !isWithdrawal(t) && t.timestamp >= monthStart)
      .reduce((s, t) => s + t.amount, 0);
    const branch = branches.get(c.branchId);
    return {
      id: c._id,
      name: c.fullName,
      phone: c.phoneNumber,
      idNumber: c.idNumber,
      status: CUSTOMER_STATUS[c.status],
      joined: c._creationTime,
      balance,
      txCount: txs.length,
      monthlyAvg: monthTotal,
      lastTx,
      agent: users.get(c.onboardedBy)?.fullName ?? "—",
      productId: c.productId ?? null,
      // Personal profile (client drawer); absent fields are null
      profile: {
        gender: c.metadata?.gender ?? null,
        birthYear: c.metadata?.birthYear ?? null,
        maritalStatus: c.metadata?.maritalStatus ?? null,
        children: c.metadata?.children ?? null,
        activityType: c.metadata?.activityType ?? null,
        activity: c.metadata?.activity ?? null,
        address: c.metadata?.address ?? null,
        landmarks: c.metadata?.landmarks ?? null,
        commitmentAmount: c.metadata?.commitmentAmount ?? null,
      },
      branch: branch?.name ?? "—",
      village: branch?.location.split(",")[0] ?? "—",
    };
  });
}

/** Deposits, withdrawals and disbursements merged into one movement list, newest first. */
function movementRows(data: Ledger) {
  const customers = byId(data.customers);
  const users = byId(data.users);
  const branches = byId(data.branches);

  const collections = data.transactions.map((t) => ({
    id: t._id as string,
    kind: "transaction" as const,
    type: isWithdrawal(t) ? ("out" as const) : ("in" as const),
    label: t.overdraft ? "Retrait (découvert)" : isWithdrawal(t) ? "Retrait" : "Dépôt",
    // Offline withdrawal that took the customer's balance below zero
    overdraft: t.overdraft === true,
    amount: t.amount,
    timestamp: t.timestamp,
    customerId: t.customerId,
    client: customers.get(t.customerId)?.fullName ?? "—",
    // An imported row's agent is the importer; show the name from the file
    agent: t.imported
      ? t.importedAgentName ?? `${users.get(t.agentId)?.fullName ?? "—"} (import)`
      : users.get(t.agentId)?.fullName ?? "—",
    branch: branches.get(t.branchId)?.name ?? "—",
    tpe: t.imported ? "—" : t.tpeId,
    channel: t.imported ? "Import" : "TPE",
    status: t.status === "completed" ? "validée" : "annulée",
    reason: t.reversalReason ?? null,
    reversedBy: t.reversedBy ? users.get(t.reversedBy)?.fullName ?? null : null,
    recordedAt: t.recordedAt ?? null,
    location: t.location ?? null,
  }));

  const payouts = data.disbursements.map((d) => ({
    id: d._id as string,
    kind: "disbursement" as const,
    type: "out" as const,
    label: "Décaissement",
    overdraft: false,
    amount: d.amount,
    timestamp: d.timestamp,
    customerId: d.customerId,
    client: customers.get(d.customerId)?.fullName ?? "—",
    agent: users.get(d.initiatedBy)?.fullName ?? "—",
    branch: branches.get(d.branchId)?.name ?? "—",
    tpe: "—",
    channel: d.payoutMethod === "mobile_money" ? "Mobile money" : "Agence",
    status:
      d.status === "pending"
        ? "en attente"
        : d.status === "rejected"
          ? "annulée"
          : "validée",
    reason: null,
    reversedBy: null,
    recordedAt: null,
    location: null,
  }));

  return [...collections, ...payouts].sort((a, b) => b.timestamp - a.timestamp);
}

/** Dashboard KPIs, six-month volume, the five most recently active clients and the latest movements. */
export const dashboard = query({
  args: {},
  handler: async (ctx) => {
    const branchId = await requireAuditor(ctx);
    const now = Date.now();
    const data = await loadAll(ctx, branchId);
    const monthStart = startOfMonth(now);
    const prevMonthStart = startOfMonth(monthStart - 1);

    const completed = data.transactions.filter((t) => t.status === "completed");
    const deposits = completed.filter((t) => !isWithdrawal(t));
    const withdrawals = completed.filter(isWithdrawal);
    const paidOut = data.disbursements.filter(
      (d) => d.status === "approved" || d.status === "executed",
    );
    const sum = (xs: { amount: number }[]) => xs.reduce((s, x) => s + x.amount, 0);

    // Six-month volume, in thousands of FCFA
    const volume = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(monthStart);
      const from = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1);
      const to = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i + 1, 1);
      const inRange = (t: number) => t >= from && t < to;
      volume.push({
        m: MONTHS[new Date(from).getUTCMonth()],
        in: Math.round(sum(deposits.filter((t) => inRange(t.timestamp))) / 1000),
        out: Math.round(
          (sum(paidOut.filter((p) => inRange(p.timestamp))) +
            sum(withdrawals.filter((t) => inRange(t.timestamp)))) /
            1000,
        ),
      });
    }

    const clients = customerRows(data, now)
      .sort((a, b) => (b.lastTx ?? 0) - (a.lastTx ?? 0))
      .slice(0, 5);

    // This month's field collections (TPE deposits, not imports or the
    // partner API), by agent: the four largest
    const fieldDeposits = deposits.filter(
      (t) => t.timestamp >= monthStart && !t.imported && t.channel !== "api",
    );
    const byAgent = new Map<Id<"users">, { collected: number; txCount: number; serials: Set<string> }>();
    for (const t of fieldDeposits) {
      const a = byAgent.get(t.agentId) ?? { collected: 0, txCount: 0, serials: new Set<string>() };
      a.collected += t.amount;
      a.txCount += 1;
      // The TPEs that recorded them, even if the agent has changed TPE since
      a.serials.add(t.tpeId);
      byAgent.set(t.agentId, a);
    }
    const users = byId(data.users);
    const branches = byId(data.branches);
    const topCollectors = [...byAgent.entries()]
      .sort((a, b) => b[1].collected - a[1].collected)
      .slice(0, 4)
      .map(([agentId, a]) => {
        const user = users.get(agentId);
        return {
          id: agentId as string,
          name: user?.fullName ?? "—",
          branch: (user && branches.get(user.branchId)?.name) ?? "—",
          serials: [...a.serials].sort(),
          collected: a.collected,
          txCount: a.txCount,
        };
      });

    // "À traiter": what waits on the back office, most urgent first
    const pending = data.disbursements.filter((d) => d.status === "pending");
    const today = new Date(now).toISOString().split("T")[0];
    const dayStart = startOfDay(now);
    const [discrepancies, lastCheck, closedToday] = await Promise.all([
      ctx.db
        .query("reconciliations")
        .withIndex("by_branch_status", (q) => q.eq("branchId", branchId).eq("status", "discrepancy"))
        .filter((q) => q.gte(q.field("timestamp"), now - 7 * DAY))
        .collect(),
      ctx.db.query("ledgerChecks").order("desc").first(),
      Promise.all(
        data.users.map((u) =>
          ctx.db
            .query("reconciliations")
            .withIndex("by_agent_date", (q) => q.eq("agentId", u._id).eq("date", today))
            .first(),
        ),
      ),
    ]);
    // Agents who collected today and whose cash isn't counted yet (as openSessions)
    const closed = new Set(closedToday.flatMap((r) => (r ? [r.agentId] : [])));
    const openSessions = new Set(
      data.transactions
        .filter(
          (t) =>
            t.timestamp >= dayStart &&
            t.status === "completed" &&
            !t.imported &&
            users.has(t.agentId) && // current branch staff, as openSessions
            !closed.has(t.agentId),
        )
        .map((t) => t.agentId),
    ).size;
    const latestGap = discrepancies.sort((a, b) => b.timestamp - a.timestamp)[0];
    const todo = {
      disbursements: {
        count: pending.length,
        amount: sum(pending),
        oldest: pending.length ? Math.min(...pending.map((d) => d.timestamp)) : null,
      },
      discrepancies: {
        count: discrepancies.length,
        variance: discrepancies.reduce((s, r) => s + r.variance, 0),
        latest: latestGap
          ? { agent: users.get(latestGap.agentId)?.fullName ?? "—", variance: latestGap.variance, date: latestGap.date }
          : null,
      },
      openSessions,
      prospects: data.customers.filter((c) => c.status === "prospect").length,
      ledger: lastCheck
        ? {
            at: lastCheck.at,
            ok: !lastCheck.error && lastCheck.mismatches.length === 0,
            mismatches: lastCheck.mismatches.length,
            failed: !!lastCheck.error,
          }
        : null,
    };

    // Field collections per agent per day over the last 28 days (heatmap)
    const heatStart = dayStart - 27 * DAY;
    const heat = new Map<Id<"users">, number[]>();
    for (const t of deposits) {
      if (t.timestamp < heatStart || t.imported || t.channel === "api") continue;
      const row = heat.get(t.agentId) ?? Array(28).fill(0);
      row[Math.floor((t.timestamp - heatStart) / DAY)] += t.amount;
      heat.set(t.agentId, row);
    }
    const heatmap = {
      start: heatStart,
      agents: [...heat.entries()]
        .map(([agentId, days]) => ({
          id: agentId as string,
          name: users.get(agentId)?.fullName ?? "—",
          days,
          total: days.reduce((s, x) => s + x, 0),
        }))
        .sort((a, b) => b.total - a.total)
        .slice(0, 8),
    };

    return {
      todo,
      heatmap,
      kpis: {
        activeClients: data.customers.filter((c) => c.status === "verified").length,
        newClientsMonth: data.customers.filter((c) => c._creationTime >= monthStart).length,
        totalSavings: sum(deposits) - sum(withdrawals),
        txMonth: completed.filter((t) => t.timestamp >= monthStart).length,
        txPrevMonth: completed.filter(
          (t) => t.timestamp >= prevMonthStart && t.timestamp < monthStart,
        ).length,
        pendingDisbursements: data.disbursements.filter((d) => d.status === "pending").length,
        pendingDisbursementsAmount: sum(
          data.disbursements.filter((d) => d.status === "pending"),
        ),
      },
      volume,
      clients,
      recent: movementRows(data).slice(0, 6),
      topCollectors,
      collectedMonth: sum(fieldDeposits),
      branchCount: data.branches.length,
      agentCount: data.users.length,
    };
  },
});

/** The branch's customers with balances and activity for the Clients page. */
export const listCustomers = query({
  args: {},
  handler: async (ctx) => {
    const data = await loadAll(ctx, await requireAuditor(ctx));
    return customerRows(data, Date.now());
  },
});

/** The 10 most recent movements of one customer of the caller's branch. */
export const customerHistory = query({
  args: { customerId: v.id("customers") },
  handler: async (ctx, args) => {
    const branchId = await requireAuditor(ctx);
    const customer = await ctx.db.get(args.customerId);
    if (!customer || customer.branchId !== branchId) throw new ConvexError("FORBIDDEN");
    const data = await loadAll(ctx, branchId);
    return movementRows(data)
      .filter((m) => m.customerId === args.customerId)
      .slice(0, 10);
  },
});

/**
 * Deposit days for the client panel's "Régularité" calendar: the total
 * deposited per UTC day over the last 12 weeks (completed deposits only),
 * plus the client's first completed deposit.
 */
export const customerActivity = query({
  args: { customerId: v.id("customers") },
  handler: async (ctx, args) => {
    const branchId = await requireAuditor(ctx);
    const customer = await ctx.db.get(args.customerId);
    if (!customer || customer.branchId !== branchId) throw new ConvexError("FORBIDDEN");
    const deposits = (
      await ctx.db
        .query("transactions")
        .withIndex("by_branch", (q) => q.eq("branchId", branchId))
        .filter((q) => q.and(q.eq(q.field("customerId"), args.customerId), q.eq(q.field("status"), "completed")))
        .collect()
    ).filter((t) => !isWithdrawal(t));
    const since = startOfDay(Date.now()) - 83 * 86_400_000;
    const days: Record<string, number> = {};
    let first: { timestamp: number; amount: number } | null = null;
    for (const t of deposits) {
      if (!first || t.timestamp < first.timestamp) first = { timestamp: t.timestamp, amount: t.amount };
      if (t.timestamp < since) continue;
      const day = new Date(t.timestamp).toISOString().slice(0, 10);
      days[day] = (days[day] ?? 0) + t.amount;
    }
    return { days, firstDeposit: first };
  },
});

/** The branch's movements, optionally only those since `since`. */
export const listMovements = query({
  args: { since: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const data = await loadAll(ctx, await requireAuditor(ctx));
    const rows = movementRows(data);
    return args.since ? rows.filter((r) => r.timestamp >= args.since!) : rows;
  },
});

/**
 * Staff with role, branch, assigned TPE and this month's collections for the
 * Agents page: every branch for IT admins, the caller's branch for auditors.
 */
export const listAgents = query({
  args: {},
  handler: async (ctx) => {
    const scope = await requireStaffViewer(ctx);
    const now = Date.now();
    const monthStart = startOfMonth(now);
    const [data, devices] = await Promise.all([
      loadAll(ctx, scope),
      ctx.db.query("devices").collect(),
    ]);
    const branches = byId(data.branches);
    const deviceOf = await devicesByUser(ctx, devices);

    return Promise.all(
      data.users.map(async (u) => {
        const device = deviceOf.get(u._id) ?? null;
        const monthTx = data.transactions.filter(
          (t) =>
            t.agentId === u._id && t.status === "completed" && !t.imported && t.timestamp >= monthStart,
        );
        let roles: string[] = [];
        let canCollect = false;
        try {
          roles = (await authz.getUserRoles(ctx, u._id)).map((r) => r.role);
          canCollect = await authz.can(ctx, u._id, "transactions:collect");
        } catch {
          // Role lookup is informative only; ignore component errors
        }
        return {
          id: u._id,
          name: u.fullName,
          phone: u.phoneNumber,
          email: u.email,
          branch: branches.get(u.branchId)?.name ?? "—",
          role: roles.map((r) => ROLE_LABELS[r] ?? r).join(", ") || "—",
          roleKeys: roles,
          status: u.status,
          canCollect,
          clients: data.customers.filter((c) => c.onboardedBy === u._id).length,
          collected: monthTx.filter((t) => !isWithdrawal(t)).reduce((s, t) => s + t.amount, 0),
          txMonth: monthTx.length,
          device: device && {
            serial: device.serialNumber,
            model: device.model,
            status: device.status,
            lastSync: device.lastSync,
            telemetry: device.telemetry ?? null,
          },
        };
      }),
    );
  },
});

/**
 * The TPE fleet with its agents and last binding actor names: every device for
 * IT admins, the devices bound to the branch's staff for auditors.
 */
export const listDevices = query({
  args: {},
  handler: async (ctx) => {
    const scope = await requireStaffViewer(ctx);
    const [devices, users] = await Promise.all([
      ctx.db.query("devices").collect(),
      ctx.db.query("users").collect(),
    ]);
    const usersById = byId(users);
    const agentsOf = new Map(
      await Promise.all(devices.map(async (d) => [d._id as string, await agentsOfDevice(ctx, d)] as const)),
    );
    const visible =
      scope === null
        ? devices
        : devices.filter((d) =>
            [...agentsOf.get(d._id)!, ...(d.requestedBy ? [d.requestedBy] : [])].some(
              (id) => usersById.get(id)?.branchId === scope,
            ),
          );
    const name = (id: Id<"users">) => usersById.get(id)?.fullName ?? "—";
    return visible.map((d) => {
      const agents = agentsOf.get(d._id)!;
      // A request from an agent already on the TPE is moot
      const request = d.requestedBy && !agents.includes(d.requestedBy) ? d.requestedBy : null;
      const reporter = d.telemetry?.reportedBy;
      return {
        serial: d.serialNumber,
        model: d.model,
        status: d.status,
        lastSync: d.lastSync,
        // Last check-in report from the phone (devices:heartbeat), if any
        telemetry: d.telemetry ?? null,
        // Agent signed in at that check-in
        inUseBy: reporter ? { id: reporter as string, name: name(reporter) } : null,
        // Agents allowed on this TPE (shared TPEs have several)
        agents: agents.map((id) => ({ id: id as string, name: name(id) })),
        boundBy: d.boundBy ? name(d.boundBy) : null,
        boundAt: d.boundAt ?? null,
        // Pending "liaison" request from an agent's phone (devices:registerMine)
        requestedBy: request,
        requester: request ? name(request) : null,
        requestedAt: request ? d.requestedAt ?? null : null,
      };
    });
  },
});

/** The branch's end-of-day reconciliations with the day's collection count and TPE. */
export const listReconciliations = query({
  args: {},
  handler: async (ctx) => {
    const branchId = await requireAuditor(ctx);
    const [recs, users, transactions, devices] = await Promise.all([
      ctx.db
        .query("reconciliations")
        .order("desc")
        .filter((q) => q.eq(q.field("branchId"), branchId))
        .collect(),
      ctx.db.query("users").collect(),
      ctx.db.query("transactions").withIndex("by_branch", (q) => q.eq("branchId", branchId)).collect(),
      ctx.db.query("devices").collect(),
    ]);
    const usersById = byId(users);
    const deviceOf = await devicesByUser(ctx, devices);

    return recs.map((r) => {
      const dayStart = Date.parse(r.date + "T00:00:00Z");
      const dayTx = transactions.filter(
        (t) =>
          t.agentId === r.agentId &&
          t.status === "completed" &&
          !t.imported &&
          t.timestamp >= dayStart &&
          t.timestamp < dayStart + DAY,
      );
      const device = deviceOf.get(r.agentId);
      return {
        id: r._id,
        agentId: r.agentId,
        date: r.date,
        agent: usersById.get(r.agentId)?.fullName ?? "—",
        verifiedBy: usersById.get(r.verifiedBy)?.fullName ?? "—",
        tpe: device?.serialNumber ?? "—",
        timestamp: r.timestamp,
        status: r.status,
        txCount: dayTx.length,
        expected: r.systemExpectedAmount,
        counted: r.physicalCashReceived,
        variance: r.variance,
        notes: r.notes ?? "",
      };
    });
  },
});

/**
 * The branch's agents with completed collections today and no reconciliation yet — candidates for the end-of-day cash drop.
 */
export const openSessions = query({
  args: {},
  handler: async (ctx) => {
    const branchId = await requireAuditor(ctx);
    const now = Date.now();
    const today = new Date(now).toISOString().split("T")[0];
    const dayStart = startOfDay(now);
    const [users, transactions, devices] = await Promise.all([
      ctx.db.query("users").filter((q) => q.eq(q.field("branchId"), branchId)).collect(),
      ctx.db
        .query("transactions")
        .withIndex("by_branch", (q) => q.eq("branchId", branchId))
        .filter((q) => q.gte(q.field("timestamp"), dayStart))
        .collect(),
      ctx.db.query("devices").collect(),
    ]);
    const deviceOf = await devicesByUser(ctx, devices);

    const sessions = [];
    for (const u of users) {
      const txs = transactions.filter(
        (t) => t.agentId === u._id && t.status === "completed" && !t.imported,
      );
      if (txs.length === 0) continue;
      const done = await ctx.db
        .query("reconciliations")
        .withIndex("by_agent_date", (q) => q.eq("agentId", u._id).eq("date", today))
        .first();
      if (done) continue;
      sessions.push({
        agentId: u._id as Id<"users">,
        agent: u.fullName,
        date: today,
        tpe: deviceOf.get(u._id)?.serialNumber ?? "—",
        opened: Math.min(...txs.map((t) => t.timestamp)),
        txCount: txs.length,
        expected: txs.reduce((s, t) => s + signedAmount(t), 0),
      });
    }
    return sessions;
  },
});

/**
 * Paramètres: the caller's institution (name, country, currency, licence)
 * and its branches. Any signed-in staff member may read it. Agent and client
 * counts per branch, and member counts per role, are only filled for staff
 * who can view the team (staff:manage, devices:bind or transactions:audit);
 * an auditor gets them for their own branch only. Others get null counts.
 */
export const institution = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const branch = await ctx.db.get(user.branchId);
    const org = branch ? await ctx.db.get(branch.organizationId) : null;
    if (!branch || !org) return null;
    const branches = await ctx.db
      .query("branches")
      .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
      .collect();

    let scope: Scope | undefined;
    try { scope = await requireStaffViewer(ctx); } catch { scope = undefined; }
    const visible = scope === undefined ? [] : branches.filter((b) => scope === null || b._id === scope);
    const counts = new Map<string, { agents: number; clients: number }>();
    const roleCounts: Record<string, number> = {};
    for (const b of visible) {
      const [users, customers] = await Promise.all([
        ctx.db.query("users").filter((q) => q.eq(q.field("branchId"), b._id)).collect(),
        ctx.db.query("customers").withIndex("by_branch", (q) => q.eq("branchId", b._id)).collect(),
      ]);
      counts.set(b._id, { agents: users.filter((u) => u.status === "active").length, clients: customers.length });
      for (const u of users) {
        if (u.status !== "active") continue;
        const roles = await authz.getUserRoles(ctx, u._id).catch(() => []);
        for (const r of new Set(roles.map((x) => x.role))) roleCounts[r] = (roleCounts[r] ?? 0) + 1;
      }
    }

    return {
      name: org.name,
      country: org.country,
      currency: org.currency,
      licenseNumber: org.licenseNumber,
      logoUrl: org.logoUrl ?? null,
      branches: branches
        .map((b) => ({
          id: b._id,
          name: b.name,
          code: b.code,
          location: b.location,
          mine: b._id === user.branchId,
          agents: counts.get(b._id)?.agents ?? null,
          clients: counts.get(b._id)?.clients ?? null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "fr")),
      roleCounts: scope === undefined ? null : roleCounts,
      countsScope: scope === undefined ? "none" : scope === null ? "all" : "branch",
    };
  },
});
