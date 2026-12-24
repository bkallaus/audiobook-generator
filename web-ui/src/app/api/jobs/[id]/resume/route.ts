import { NextResponse } from 'next/server';
import { JobBusyError, resumeJob } from '@/lib/jobs';

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    try {
        const job = resumeJob(id);
        if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });
        return NextResponse.json(job);
    } catch (error) {
        if (error instanceof JobBusyError) {
            return NextResponse.json({ error: 'A job is already running' }, { status: 409 });
        }
        throw error;
    }
}
