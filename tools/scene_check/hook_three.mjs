// 確認用：ブラウザーの importmap の代わり。three などを、リポジトリの vendor/ から読む（KK_REPO にリポジトリのフォルダ）
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const repo = process.env.KK_REPO;
const at = (p) => ({ url: pathToFileURL(path.join(repo, p)).href, shortCircuit: true });
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'three') return at('vendor/three/build/three.module.js');
  if (specifier.startsWith('three/addons/')) return at('vendor/three/examples/jsm/' + specifier.slice(13));
  if (specifier === 'camera-controls') return at('vendor/camera-controls/camera-controls.module.js');
  return nextResolve(specifier, context);
}
