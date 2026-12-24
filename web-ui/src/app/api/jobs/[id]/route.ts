import { NextResponse } from 'next/server';
import { cancelJob, getJob } from '@/lib/jobs';

type Context = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Context) {
    const { id } = await params;
    const job = getJob(id);
    if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });
    return NextResponse.json(job);
}

export async function DELETE(_req: Request, { params }: Context) {
    const { id } = await params;
    if (!(await cancelJob(id))) return NextResponse.json({ error: 'Job not found' }, { status: 404 });
    return NextResponse.json({ success: true });
}
