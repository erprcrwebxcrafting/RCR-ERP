import { NextRequest, NextResponse } from "next/server";
import {
  markSingleAttendanceInDb,
  clearSingleAttendanceInDb,
  bulkMarkAttendanceInDb,
  type BulkAttendanceEntry,
} from "@/app/supervisor/labours/[id]/attendance-service";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: labourId } = await params;
    const body = await req.json();
    const action = body?.action as string;

    if (action === "mark") {
      const result = await markSingleAttendanceInDb(
        labourId,
        body?.dateStr,
        Number(body?.hajari)
      );
      if ("error" in result) {
        return NextResponse.json({ error: result.error }, { status: result.statusCode ?? 400 });
      }
      return NextResponse.json(result);
    }

    if (action === "clear") {
      const result = await clearSingleAttendanceInDb(labourId, body?.dateStr);
      if ("error" in result) {
        return NextResponse.json({ error: result.error }, { status: result.statusCode ?? 400 });
      }
      return NextResponse.json(result);
    }

    if (action === "bulk") {
      const entries = (body?.entries || []) as BulkAttendanceEntry[];
      const result = await bulkMarkAttendanceInDb(labourId, entries);
      if ("error" in result) {
        return NextResponse.json({ error: result.error }, { status: result.statusCode ?? 400 });
      }
      return NextResponse.json(result);
    }

    return NextResponse.json({ error: "Invalid attendance action." }, { status: 400 });
  } catch (err: any) {
    console.error("Attendance API error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to save attendance." },
      { status: 500 }
    );
  }
}
