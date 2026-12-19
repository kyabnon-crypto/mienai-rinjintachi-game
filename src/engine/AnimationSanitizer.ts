import * as THREE from 'three';

const KAZOERU_BLOCKED_BONES =
  /(Head|Neck|Shoulder|Arm|ForeArm|Hand|Bone_016|Bone_017|Bone_036|Bone_037)/i;

/**
 * モデル固有のリグ・アニメーション不具合を補正するサニタイザ。
 * kazoeru.glb は Walking/Running クリップに腕・手・指の極端な回転と
 * 頭/手配下の付属ボーンの歪み、および不整合な position/scale トラックが含まれるため、
 * 脚の歩行モーションのみを活かし、手と頭のバインドポーズ形状を保護する。
 */
export function sanitizeAnimationClip(
  charId: string,
  clip: THREE.AnimationClip
): THREE.AnimationClip {
  if (charId !== 'kazoeru') {
    return clip;
  }

  const filteredTracks = clip.tracks.filter((track) => {
    // scale トラックは全ボーン除外（潰れ防止）
    if (track.name.endsWith('.scale')) {
      return false;
    }
    // position トラックは Hips の軽い上下移動以外は除外（脚や頭のズレ防止）
    if (track.name.endsWith('.position')) {
      return false;
    }
    // 手・腕・肩・首・頭まわりの歪む回転トラックを除外
    if (KAZOERU_BLOCKED_BONES.test(track.name)) {
      return false;
    }
    return true;
  });

  return new THREE.AnimationClip(clip.name, clip.duration, filteredTracks);
}
