import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { connectDB } from '@/lib/mongodb';
import Project from '@/models/Project';
import Photo from '@/models/Photo';
import cloudinary from '@/lib/cloudinary';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EDITABLE = [
  'orderNumber', 'address', 'city', 'state', 'pincode', 'platform', 'courier', 'awb', 'payment', 'codAmount', 'label',
  'manifest', 'product', 'sku', 'photoDpi', 'amount', 'paymentStatus', 'paidAt', 'ret',
  'name', 'customer', 'phone', 'notes', 'status', 'unit', 'page', 'frame', 'grid', 'marks', 'layoutMode', 'items', 'pageCount', 'slots'];

const notFound = () => NextResponse.json({ error: 'Order not found' }, { status: 404 });
const validId = (id) => mongoose.Types.ObjectId.isValid(id);

export async function GET(req, { params }) {
  try {
    const { id } = await params;
    if (!validId(id)) return notFound();
    await connectDB();
    const project = await Project.findById(id).lean();
    if (!project) return notFound();
    return NextResponse.json({ project });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function PUT(req, { params }) {
  try {
    const { id } = await params;
    if (!validId(id)) return notFound();
    await connectDB();
    const body = await req.json();
    const update = {};
    for (const key of EDITABLE) if (key in body) update[key] = body[key];
    const project = await Project.findByIdAndUpdate(id, { $set: update }, { new: true }).lean();
    if (!project) return notFound();
    return NextResponse.json({ ok: true, updatedAt: project.updatedAt });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

// DELETE /api/projects/:id?photos=1  — also delete this order's photos, label and manifest from Cloudinary.
// Files that another order still uses (e.g. after "Duplicate") are never deleted.
export async function DELETE(req, { params }) {
  try {
    const { id } = await params;
    if (!validId(id)) return notFound();
    await connectDB();
    const withPhotos = new URL(req.url).searchParams.get('photos') === '1';
    const project = await Project.findByIdAndDelete(id).lean();
    if (!project) return notFound();
    let removed = 0;
    let kept = 0;
    if (withPhotos) {
      const photos = await Photo.find({ project: id }).lean();
      // photos placed on magnets of another order stay
      const usedElsewhere = new Set(
        (await Project.distinct('slots.photoId', { 'slots.photoId': { $in: photos.map((p) => String(p._id)) } })).map(String)
      );
      const toDelete = photos.filter((p) => !usedElsewhere.has(String(p._id)));
      kept = photos.length - toDelete.length;
      const ids = toDelete.map((p) => p.publicId);
      for (const k of ['label', 'manifest']) {
        const pid = project[k]?.publicId;
        if (!pid) continue;
        const shared = await Project.exists({ $or: [{ 'label.publicId': pid }, { 'manifest.publicId': pid }] });
        if (!shared) ids.push(pid);
      }
      for (let i = 0; i < ids.length; i += 100) {
        await cloudinary.api.delete_resources(ids.slice(i, i + 100)).catch((e) => console.error('Cloudinary delete failed', e));
      }
      removed = (await Photo.deleteMany({ _id: { $in: toDelete.map((p) => p._id) } })).deletedCount;
    }
    // anything not deleted stays in the library, unlinked from the deleted order
    await Photo.updateMany({ project: id }, { $set: { project: null } });
    return NextResponse.json({ ok: true, removedPhotos: removed, keptPhotos: kept });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
