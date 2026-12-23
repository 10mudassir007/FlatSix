// Compresses the Blender car exports into the files the game loads.
//   node scripts/pack-car.mjs
// Positions stay as full floats because the paint shader works in car space and
// several nodes (wheels, steering wheel, needles) rely on their exact pivots.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { statSync, mkdirSync } from 'node:fs';

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder,
  'meshopt.decoder': MeshoptDecoder,
});
mkdirSync('public/car', { recursive: true });
for (const lod of [0, 1, 2]) {
  const src = `art/export/car_lod${lod}.glb`, dst = `public/car/car_lod${lod}.glb`;
  const doc = await io.read(src);
  await doc.transform(
    dedup(),
    prune({ keepLeaves: true, keepAttributes: true }),
    weld(),
    quantize({ pattern: /^(NORMAL|COLOR)(_\d+)?$/, quantizeNormal: 10, quantizeColor: 8 }),
    reorder({ encoder: MeshoptEncoder }),
  );
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  await io.write(dst, doc);
  let tris = 0;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += p.getIndices().getCount() / 3;
  console.log(`lod${lod}`, (statSync(src).size / 1e6).toFixed(2), '->', (statSync(dst).size / 1e6).toFixed(2), 'MB',
    doc.getRoot().listNodes().length, 'nodes', doc.getRoot().listMaterials().length, 'materials', tris, 'tris');
  if (process.argv.includes('--list')) {
    for (const n of doc.getRoot().listNodes()) {
      const m = n.getMesh();
      console.log('  ', n.getName(), n.getTranslation().map((v) => +v.toFixed(3)).join(','), m ? m.listPrimitives().map((p) => `${p.getMaterial()?.getName()}:${p.getIndices().getCount() / 3}:${p.listSemantics().join('/')}`).join(' | ') : '');
    }
  }
}
