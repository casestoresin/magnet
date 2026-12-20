import { NextResponse } from 'next/server';
import { connectDB } from '@/lib/mongodb';
import cloudinary from '@/lib/cloudinary';
import Project from '@/models/Project';
import { parseLabel } from '@/lib/label-parse';
import { pdfItemsToText } from '@/lib/pdf-text';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// POST /api/projects/fill-amounts[?dry=1]
// For orders that have a saved PDF label but no amount yet: read the label and fill the amount
// (and the payment type if empty). dry=1 only reports what it would fill.
export async function POST(req) {
  try {
    const dry = new URL(req.url).searchParams.get('dry') === '1';
    await connectDB();
    const orders = await Project.find({
      'label.publicId': { $exists: true, $ne: null },
      'label.format': 'pdf',
      $or: [{ amount: '' }, { amount: null }, { amount: { $exists: false } }],
    })
      .select('_id name label payment amount')
      .lean();

    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const results = [];
    for (const o of orders.slice(0, 200)) {
      try {
        const url = cloudinary.utils.private_download_url(o.label.publicId, 'pdf', {
          resource_type: 'image',
          type: 'upload',
          expires_at: Math.floor(Date.now() / 1000) + 300,
        });
        const res = await fetch(url);
        if (!res.ok) throw new Error(`download ${res.status}`);
        const pdf = await pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()), verbosity: 0, isEvalSupported: false }).promise;
        const text = pdfItemsToText((await (await pdf.getPage(1)).getTextContent()).items);
        const parsed = parseLabel(text, o.label.name || '');
        const update = {};
        if (parsed.amount) update.amount = parsed.amount;
        if (!o.payment && parsed.payment) update.payment = parsed.payment;
        if (parsed.payment === 'COD' && parsed.codAmount) update.codAmount = parsed.codAmount;
        if (!dry && Object.keys(update).length) await Project.updateOne({ _id: o._id }, { $set: update });
        results.push({ id: o._id, name: o.name, ...update, ok: !!update.amount });
      } catch (e) {
        results.push({ id: o._id, name: o.name, ok: false, error: e.message });
      }
    }
    return NextResponse.json({ dry, checked: orders.length, filled: results.filter((r) => r.ok).length, results });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
