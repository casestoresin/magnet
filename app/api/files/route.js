import { NextResponse } from 'next/server';
import { connectDB } from '@/lib/mongodb';
import cloudinary from '@/lib/cloudinary';
import Project from '@/models/Project';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Only label / manifest files can be reached through this route
function allowed(publicId) {
  const base = process.env.CLOUDINARY_FOLDER || 'custom-magnets';
  return typeof publicId === 'string' && (publicId.startsWith(`${base}/labels/`) || publicId.startsWith(`${base}/manifests/`));
}

// GET /api/files?publicId=…&format=pdf → redirect to a short-lived signed download of the ORIGINAL file.
// (This Cloudinary account blocks plain PDF delivery links, which return 401.)
export async function GET(req) {
  const sp = new URL(req.url).searchParams;
  const publicId = sp.get('publicId');
  const format = (sp.get('format') || 'pdf').replace(/[^a-z0-9]/gi, '');
  if (!allowed(publicId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const url = cloudinary.utils.private_download_url(publicId, format, {
    resource_type: 'image',
    type: 'upload',
    expires_at: Math.floor(Date.now() / 1000) + 600,
  });
  return NextResponse.redirect(url);
}

// DELETE /api/files?publicId=… — remove a replaced/removed label or manifest,
// but only when no order points to it any more.
export async function DELETE(req) {
  try {
    const publicId = new URL(req.url).searchParams.get('publicId');
    if (!allowed(publicId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    await connectDB();
    const used = await Project.exists({ $or: [{ 'label.publicId': publicId }, { 'manifest.publicId': publicId }] });
    if (used) return NextResponse.json({ ok: true, kept: true });
    await cloudinary.uploader.destroy(publicId, { resource_type: 'image' });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
