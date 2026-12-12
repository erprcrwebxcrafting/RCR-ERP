import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { getDaysInMonth } from "date-fns";

export type SerializedAttendanceRecord = {
  id: string;
  labourId: string;
  date: string;
  status: string;
  hajari: number;
  hajariRate: number;
  createdAt: string;
};

export type BulkAttendanceEntry = {
  dateStr: string;
  hajari: number | "clear";
};

function parseDateStr(dateStr: string) {
  const parts = dateStr.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => isNaN(n))) return null;
  const [year, month, day] = parts;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
  const targetDate = new Date(date);
  targetDate.setHours(0, 0, 0, 0);
  return { year, month, day, date, targetDate };
}

function toUtcDateKey(d: Date) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function computeAppliedRate(
  labour: { dailyWage: number | null; labourCategory?: { name?: string | null; dailyWage: number } | null },
  existing: { hajariRate: number } | null | undefined,
  date: Date
) {
  if (existing) return existing.hajariRate;
  if (labour.labourCategory?.name === "Fitter Foreman") {
    const monthlySalary = Math.round((labour.dailyWage || 0) * 30);
    const daysInMonth = getDaysInMonth(date);
    return monthlySalary / daysInMonth;
  }
  return labour.dailyWage ?? labour.labourCategory?.dailyWage ?? 0;
}

function checkInactiveStatus(
  statusHistory: { status: string; effectiveDate: Date; reason: string | null }[],
  labourActive: boolean,
  targetDate: Date
) {
  const targetTime = targetDate.getTime();
  let matched: { status: string; effectiveDate: Date; reason: string | null } | undefined;

  for (const h of statusHistory) {
    const eff = new Date(h.effectiveDate);
    eff.setHours(0, 0, 0, 0);
    if (eff.getTime() <= targetTime) {
      matched = h;
      break;
    }
  }

  if (matched && matched.status === "INACTIVE") {
    return {
      inactive: true,
      message: `Marked INACTIVE on ${matched.effectiveDate.toLocaleDateString()} (${matched.reason || "None provided"})`,
    };
  }
  if (!matched && !labourActive) {
    return { inactive: true, message: "Currently inactive" };
  }
  return { inactive: false, message: "" };
}

function serializeRecord(r: {
  id: string;
  labourId: string;
  date: Date;
  status: string;
  hajari: number;
  hajariRate: number;
  createdAt: Date;
}): SerializedAttendanceRecord {
  return {
    id: r.id,
    labourId: r.labourId,
    date: r.date.toISOString(),
    status: r.status,
    hajari: r.hajari,
    hajariRate: r.hajariRate,
    createdAt: r.createdAt.toISOString(),
  };
}

export async function markSingleAttendanceInDb(
  labourId: string,
  dateStr: string,
  hajari: number
): Promise<{ success: true; record: SerializedAttendanceRecord } | { error: string; statusCode?: number }> {
  if (!labourId || !dateStr) {
    return { error: "Labour ID and Date are required.", statusCode: 400 };
  }
  if (typeof hajari !== "number" || isNaN(hajari) || hajari < 0) {
    return { error: "Invalid hajari value.", statusCode: 400 };
  }

  const parsed = parseDateStr(dateStr);
  if (!parsed) return { error: "Invalid date format.", statusCode: 400 };
  const { date, targetDate } = parsed;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (targetDate.getTime() > today.getTime()) {
    return { error: "Attendance date cannot be in the future.", statusCode: 400 };
  }

  const [session, labour, lastStatus, existing] = await Promise.all([
    auth(),
    prisma.labour.findUnique({
      where: { id: labourId },
      include: { labourCategory: true },
    }),
    prisma.labourStatusHistory.findFirst({
      where: {
        labourId,
        effectiveDate: { lte: targetDate },
      },
      orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
    }),
    prisma.attendance.findUnique({
      where: { labourId_date: { labourId, date } },
    }),
  ]);

  const markedById = (session?.user as any)?.id as string;
  const role = (session?.user as any)?.role as string;
  if (!markedById) {
    return { error: "Unauthorized. Please log in again.", statusCode: 401 };
  }
  if (!labour) {
    return { error: "Labour not found.", statusCode: 404 };
  }

  if (role === "SUPERVISOR") {
    const assignment = await prisma.siteSupervisor.findUnique({
      where: { siteId_supervisorId: { siteId: labour.siteId, supervisorId: markedById } },
      select: { id: true },
    });
    if (!assignment) {
      return { error: "You are not assigned to this labourer's site.", statusCode: 403 };
    }
  } else if (role !== "ADMIN") {
    return { error: "Forbidden.", statusCode: 403 };
  }

  if (labour.labourCategory?.name === "Fitter Foreman" && hajari > 1) {
    return { error: `Fitter Foreman (${labour.name}) cannot have more than 1 hajari per day.`, statusCode: 400 };
  }

  const joiningDate = new Date(labour.joiningDate || labour.createdAt);
  joiningDate.setHours(0, 0, 0, 0);
  if (targetDate.getTime() < joiningDate.getTime()) {
    return { error: `Cannot mark attendance for ${labour.name} before their joining date (${joiningDate.toLocaleDateString()}).`, statusCode: 400 };
  }

  if (lastStatus && lastStatus.status === "INACTIVE") {
    return { error: `Cannot mark attendance for ${labour.name}. They were marked as INACTIVE on ${lastStatus.effectiveDate.toLocaleDateString()} (Reason: ${lastStatus.reason || "None provided"}).`, statusCode: 400 };
  } else if (!lastStatus && !labour.active) {
    return { error: `Cannot mark attendance for ${labour.name} as they are currently inactive.`, statusCode: 400 };
  }

  if (existing) {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    if (existing.createdAt.getTime() < thirtyDaysAgo.getTime()) {
      return { error: `Cannot edit attendance for ${labour.name} as it was recorded more than 30 days ago.`, statusCode: 400 };
    }
  }

  const appliedRate = computeAppliedRate(labour, existing, date);
  const status = hajari > 0 ? "PRESENT" : "ABSENT";
  const now = new Date();
  const shouldTouchLabour = !labour.updatedAt || now.getTime() - new Date(labour.updatedAt).getTime() > 60_000;

  const upsertPromise = prisma.attendance.upsert({
    where: { labourId_date: { labourId, date } },
    create: {
      siteId: labour.siteId,
      labourId,
      date,
      status,
      hajari,
      hajariRate: appliedRate,
      markedById,
    },
    update: {
      status,
      hajari,
      hajariRate: appliedRate,
      createdAt: now,
    },
  });

  const [saved] = shouldTouchLabour
    ? await Promise.all([
        upsertPromise,
        (prisma.labour as any).update({
          where: { id: labourId },
          data: { updatedAt: now },
        }),
      ])
    : [await upsertPromise];

  return { success: true, record: serializeRecord(saved) };
}

export async function clearSingleAttendanceInDb(
  labourId: string,
  dateStr: string
): Promise<{ success: true; deletedDate: string } | { error: string; statusCode?: number }> {
  if (!labourId || !dateStr) {
    return { error: "Labour ID and Date are required.", statusCode: 400 };
  }

  const parsed = parseDateStr(dateStr);
  if (!parsed) return { error: "Invalid date format.", statusCode: 400 };
  const { date } = parsed;

  const [session, labour, existing] = await Promise.all([
    auth(),
    prisma.labour.findUnique({ where: { id: labourId }, select: { id: true, siteId: true, updatedAt: true } }),
    prisma.attendance.findUnique({ where: { labourId_date: { labourId, date } } }),
  ]);

  const userId = (session?.user as any)?.id as string;
  const role = (session?.user as any)?.role as string;
  if (!userId) return { error: "Unauthorized. Please log in again.", statusCode: 401 };
  if (!labour) return { error: "Labour not found.", statusCode: 404 };

  if (role === "SUPERVISOR") {
    const assignment = await prisma.siteSupervisor.findUnique({
      where: { siteId_supervisorId: { siteId: labour.siteId, supervisorId: userId } },
      select: { id: true },
    });
    if (!assignment) return { error: "You are not assigned to this labourer's site.", statusCode: 403 };
  } else if (role !== "ADMIN") {
    return { error: "Forbidden.", statusCode: 403 };
  }

  if (!existing) return { success: true, deletedDate: dateStr };

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  if (existing.createdAt.getTime() < thirtyDaysAgo.getTime()) {
    return { error: "Cannot clear attendance as it was recorded more than 30 days ago.", statusCode: 400 };
  }

  const now = new Date();
  const shouldTouchLabour = !labour.updatedAt || now.getTime() - new Date(labour.updatedAt).getTime() > 60_000;

  if (shouldTouchLabour) {
    await Promise.all([
      prisma.attendance.delete({ where: { labourId_date: { labourId, date } } }),
      (prisma.labour as any).update({ where: { id: labourId }, data: { updatedAt: now } }),
    ]);
  } else {
    await prisma.attendance.delete({ where: { labourId_date: { labourId, date } } });
  }

  return { success: true, deletedDate: dateStr };
}

export async function bulkMarkAttendanceInDb(
  labourId: string,
  entries: BulkAttendanceEntry[]
): Promise<
  | {
      success: true;
      records: SerializedAttendanceRecord[];
      deletedDates: string[];
      appliedCount: number;
      skipped: { dateStr: string; reason: string }[];
    }
  | { error: string; statusCode?: number }
> {
  if (!labourId || !Array.isArray(entries) || entries.length === 0) {
    return { error: "Please select at least one date to mark attendance.", statusCode: 400 };
  }
  if (entries.length > 62) {
    return { error: "Maximum 62 days can be updated in a single batch.", statusCode: 400 };
  }

  const dedupMap = new Map<string, BulkAttendanceEntry>();
  for (const entry of entries) {
    if (entry?.dateStr) {
      dedupMap.set(entry.dateStr, entry);
    }
  }

  const parsedEntries: {
    dateStr: string;
    hajari: number | "clear";
    date: Date;
    targetDate: Date;
  }[] = [];

  for (const entry of dedupMap.values()) {
    const parsed = parseDateStr(entry.dateStr);
    if (!parsed) continue;
    if (entry.hajari !== "clear" && (typeof entry.hajari !== "number" || isNaN(entry.hajari) || entry.hajari < 0)) {
      return { error: `Invalid hajari value for ${entry.dateStr}.`, statusCode: 400 };
    }
    parsedEntries.push({
      dateStr: entry.dateStr,
      hajari: entry.hajari,
      date: parsed.date,
      targetDate: parsed.targetDate,
    });
  }

  if (parsedEntries.length === 0) {
    return { error: "No valid dates provided.", statusCode: 400 };
  }

  const parsedDates = parsedEntries.map((e) => e.date);

  const [session, labour, statusHistory, existingAttendances] = await Promise.all([
    auth(),
    prisma.labour.findUnique({
      where: { id: labourId },
      include: { labourCategory: true },
    }),
    prisma.labourStatusHistory.findMany({
      where: { labourId },
      orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
    }),
    prisma.attendance.findMany({
      where: {
        labourId,
        date: { in: parsedDates },
      },
    }),
  ]);

  const markedById = (session?.user as any)?.id as string;
  const role = (session?.user as any)?.role as string;
  if (!markedById) return { error: "Unauthorized. Please log in again.", statusCode: 401 };
  if (!labour) return { error: "Labour not found.", statusCode: 404 };

  if (role === "SUPERVISOR") {
    const assignment = await prisma.siteSupervisor.findUnique({
      where: { siteId_supervisorId: { siteId: labour.siteId, supervisorId: markedById } },
      select: { id: true },
    });
    if (!assignment) return { error: "You are not assigned to this labourer's site.", statusCode: 403 };
  } else if (role !== "ADMIN") {
    return { error: "Forbidden.", statusCode: 403 };
  }

  const isForeman = labour.labourCategory?.name === "Fitter Foreman";
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const joiningDate = new Date(labour.joiningDate || labour.createdAt);
  joiningDate.setHours(0, 0, 0, 0);

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const existingByDateStr = new Map(existingAttendances.map((att) => [toUtcDateKey(att.date), att]));

  const skipped: { dateStr: string; reason: string }[] = [];
  const deleteDates: Date[] = [];
  const clearedDateStrs: string[] = [];
  const createRows: {
    siteId: string;
    labourId: string;
    date: Date;
    status: string;
    hajari: number;
    hajariRate: number;
    markedById: string;
  }[] = [];
  const updateGroups = new Map<string, { status: string; hajari: number; ids: string[] }>();
  const savedDates: Date[] = [];

  for (const item of parsedEntries) {
    if (item.targetDate.getTime() > today.getTime()) {
      skipped.push({ dateStr: item.dateStr, reason: "Future date" });
      continue;
    }

    const existing = existingByDateStr.get(item.dateStr);

    if (item.hajari === "clear") {
      if (!existing) continue;
      if (existing.createdAt.getTime() < thirtyDaysAgo.getTime()) {
        skipped.push({ dateStr: item.dateStr, reason: "Locked (>30 days)" });
        continue;
      }
      deleteDates.push(item.date);
      clearedDateStrs.push(item.dateStr);
      continue;
    }

    if (isForeman && item.hajari > 1) {
      return { error: `Fitter Foreman (${labour.name}) cannot have more than 1 hajari per day.`, statusCode: 400 };
    }

    if (item.targetDate.getTime() < joiningDate.getTime()) {
      skipped.push({ dateStr: item.dateStr, reason: "Before joining date" });
      continue;
    }

    const statusCheck = checkInactiveStatus(statusHistory, labour.active, item.targetDate);
    if (statusCheck.inactive) {
      skipped.push({ dateStr: item.dateStr, reason: "Inactive on date" });
      continue;
    }

    if (existing && existing.createdAt.getTime() < thirtyDaysAgo.getTime()) {
      skipped.push({ dateStr: item.dateStr, reason: "Locked (>30 days)" });
      continue;
    }

    const status = item.hajari > 0 ? "PRESENT" : "ABSENT";
    savedDates.push(item.date);

    if (existing) {
      const groupKey = `${status}__${item.hajari}`;
      const existingGroup = updateGroups.get(groupKey);
      if (existingGroup) {
        existingGroup.ids.push(existing.id);
      } else {
        updateGroups.set(groupKey, { status, hajari: item.hajari, ids: [existing.id] });
      }
    } else {
      const appliedRate = computeAppliedRate(labour, null, item.date);
      createRows.push({
        siteId: labour.siteId,
        labourId,
        date: item.date,
        status,
        hajari: item.hajari,
        hajariRate: appliedRate,
        markedById,
      });
    }
  }

  const totalOps = deleteDates.length + createRows.length + savedDates.length;
  if (totalOps === 0) {
    return {
      success: true,
      records: [],
      deletedDates: [],
      appliedCount: 0,
      skipped,
    };
  }

  const now = new Date();

  const savedRows = await prisma.$transaction(async (tx) => {
    if (deleteDates.length > 0) {
      await tx.attendance.deleteMany({
        where: { labourId, date: { in: deleteDates } },
      });
    }

    if (createRows.length > 0) {
      await tx.attendance.createMany({
        data: createRows,
        skipDuplicates: true,
      });
    }

    for (const group of updateGroups.values()) {
      await tx.attendance.updateMany({
        where: { id: { in: group.ids } },
        data: {
          status: group.status,
          hajari: group.hajari,
          createdAt: now,
        },
      });
    }

    await (tx.labour as any).update({
      where: { id: labourId },
      data: { updatedAt: now },
    });

    if (savedDates.length === 0) return [];
    return tx.attendance.findMany({
      where: { labourId, date: { in: savedDates } },
    });
  });

  const appliedCount =
    createRows.length +
    Array.from(updateGroups.values()).reduce((sum, g) => sum + g.ids.length, 0) +
    deleteDates.length;

  return {
    success: true,
    records: savedRows.map(serializeRecord),
    deletedDates: clearedDateStrs,
    appliedCount,
    skipped,
  };
}
