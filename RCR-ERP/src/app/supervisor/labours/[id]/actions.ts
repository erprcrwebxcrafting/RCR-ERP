"use server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { revalidatePath } from "next/cache";
import {
  markSingleAttendanceInDb,
  clearSingleAttendanceInDb,
  bulkMarkAttendanceInDb,
  type BulkAttendanceEntry,
} from "./attendance-service";

export async function markIndividualLabourAttendance(
  labourId: string,
  dateStr: string,
  hajari: number
) {
  const res = await markSingleAttendanceInDb(labourId, dateStr, hajari);
  if (!("error" in res)) {
    revalidatePath("/supervisor/labours");
    revalidatePath("/admin/labours");
  }
  return res;
}

export async function bulkMarkIndividualLabourAttendance(
  labourId: string,
  entries: BulkAttendanceEntry[]
) {
  const res = await bulkMarkAttendanceInDb(labourId, entries);
  if (!("error" in res)) {
    revalidatePath(`/supervisor/labours/${labourId}`);
    revalidatePath("/supervisor/labours");
    revalidatePath("/admin/labours");
  }
  return res;
}

export async function toggleLabourActiveSupervisor(
  labourId: string,
  active: boolean,
  effectiveDateStr: string,
  reason?: string
) {
  const session = await auth();
  const userId = (session?.user as any)?.id as string;
  if (!userId || (session?.user as any)?.role !== "SUPERVISOR") throw new Error("Unauthorized");

  // Ownership check — supervisor can only toggle their own labours
  const labour = await prisma.labour.findUnique({ where: { id: labourId }, select: { supervisorId: true, name: true } });
  if (!labour) throw new Error("Labour not found.");
  if (labour.supervisorId !== userId) throw new Error("You can only change status of labours assigned to you.");

  const [year, month, day] = effectiveDateStr.split("-").map(Number);
  const effectiveDate = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));

  await prisma.$transaction([
    prisma.labour.update({ where: { id: labourId }, data: { active } }),
    prisma.labourStatusHistory.create({
      data: {
        labourId,
        status: active ? "ACTIVE" : "INACTIVE",
        effectiveDate,
        reason: active ? null : reason,
      },
    }),
  ]);

  revalidatePath("/supervisor/labours");
  revalidatePath(`/supervisor/labours/${labourId}`);
  revalidatePath("/admin/labours");
}

export async function clearIndividualLabourAttendance(
  labourId: string,
  dateStr: string
) {
  const res = await clearSingleAttendanceInDb(labourId, dateStr);
  if (!("error" in res)) {
    revalidatePath("/supervisor/labours");
    revalidatePath("/admin/labours");
  }
  return res;
}
