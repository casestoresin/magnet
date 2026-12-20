import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { connectDB } from '@/lib/mongodb';
import Project from '@/models/Project';
import Photo from '@/models/Photo';
import { defaultProject } from '@/lib/presets';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET /api/projects — list (lightweight).  ?order=XYZ → exact order-number lookup
export async function GET(req) {
  try {
    await connectDB();
    const sp = new URL(req.url).searchParams;
    const order = sp.get('order');
    if (order) {
      const num = order.trim();
      const fields = '_id name orderNumber customer updatedAt';
      let found = await Project.find({ orderNumber: num }).select(fields).sort({ updatedAt: -1 }).lean();
      // ?partial=1: also find orders whose number ENDS with / contains what was typed (e.g. the last 5 digits)
      if (!found.length && sp.get('partial') === '1' && num.length >= 4) {
        const safe = num.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        found = await Project.find({ orderNumber: { $regex: safe, $options: 'i' } }).select(fields).sort({ updatedAt: -1 }).limit(20).lean();
        return NextResponse.json({ projects: found, partial: true });
      }
      return NextResponse.json({ projects: found });
    }
    const projects = await Project.find({}).sort({ updatedAt: -1 }).lean();
    const counts = await Photo.aggregate([{ $match: { project: { $ne: null } } }, { $group: { _id: '$project', n: { $sum: 1 } } }]);
    const photoCount = Object.fromEntries(counts.map((c) => [String(c._id), c.n]));
    const list = projects.map((p) => {
      const filled = (p.slots || []).filter((s) => s && s.photoId);
      return {
        _id: p._id,
        name: p.name,
        orderNumber: p.orderNumber || '',
        customer: p.customer,
        phone: p.phone || '',
        city: p.city || '',
        pincode: p.pincode || '',
        awb: p.awb || '',
        platform: p.platform || '',
        hasLabel: !!p.label?.url,
        hasManifest: !!p.manifest?.url,
        // customer / accounts details (Customers page)
        address: p.address || '',
        state: p.state || '',
        courier: p.courier || '',
        payment: p.payment || '',
        codAmount: p.codAmount || '',
        amount: p.amount || '',
        paymentStatus: p.paymentStatus || 'pending',
        paidAt: p.paidAt || null,
        ret: p.ret || null,
        product: p.product || '',
        photoCount: photoCount[String(p._id)] || 0,
        status: p.status,
        unit: p.unit,
        page: p.page,
        frame: p.frame,
        pageCount: p.pageCount,
        magnetCount: filled.length,
        preview: filled.slice(0, 4).map((s) => s.url),
        updatedAt: p.updatedAt,
        createdAt: p.createdAt,
      };
    });
    return NextResponse.json({ projects: list });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

// POST /api/projects  — body: project fields, or { duplicateOf: id }
export async function POST(req) {
  try {
    await connectDB();
    const body = await req.json().catch(() => ({}));
    let data;
    if (body.duplicateOf) {
      if (!mongoose.Types.ObjectId.isValid(body.duplicateOf)) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      const src = await Project.findById(body.duplicateOf).lean();
      if (!src) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      const { _id, createdAt, updatedAt, __v, ...rest } = src;
      // A copy is a NEW order: keep the customer + design, but not this shipment's number, AWB, label or manifest
      // (sharing those made two identical "#order" cards, and deleting the copy could delete the original's files)
      data = {
        ...rest,
        name: `${src.customer || src.name} (copy)`,
        orderNumber: '',
        awb: '',
        label: null,
        manifest: null,
        status: 'draft',
      };
    } else {
      const base = defaultProject();
      data = {
        ...base,
        ...body,
        page: { ...base.page, ...(body.page || {}) },
        frame: { ...base.frame, ...(body.frame || {}) },
        grid: { ...base.grid, ...(body.grid || {}) },
        marks: { ...base.marks, ...(body.marks || {}) },
      };
    }
    const project = await Project.create(data);
    return NextResponse.json({ project }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
