import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

const CYCLE_SECONDS = 10.0;
const BAR_COUNT = 28;
const PARTICLE_COUNT = 32;

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export default function AudioWaveform3D({ isTablet = false }) {
  const barsRef = useRef();
  const particlesRef = useRef();
  const barMatRef = useRef();
  const particleMatRef = useRef();

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const barColors = useMemo(() => {
    const purple = new THREE.Color('#8B5CF6');
    const blue = new THREE.Color('#3B82F6');
    return Array.from({ length: BAR_COUNT }, (_, i) =>
      purple.clone().lerp(blue, i / (BAR_COUNT - 1))
    );
  }, []);

  const particleSeeds = useMemo(
    () =>
      Array.from({ length: PARTICLE_COUNT }, (_, i) => ({
        offset: i / PARTICLE_COUNT,
        speed: 0.35 + (i % 5) * 0.06,
        ySpread: ((i % 7) - 3) * 0.045,
        zSpread: (((i * 3) % 5) - 2) * 0.06,
      })),
    []
  );

  useFrame(({ clock }) => {
    const elapsed = clock.getElapsedTime();
    const u = (elapsed % CYCLE_SECONDS) / CYCLE_SECONDS;

    // Stage 2: Audio Extraction (0.16 -> 0.56)
    const visibility =
      smoothstep(0.15, 0.26, u) * (1 - smoothstep(0.48, 0.62, u));

    const scaleX = isTablet ? 0.85 : 1.0;

    if (barsRef.current) {
      for (let i = 0; i < BAR_COUNT; i++) {
        const norm = i / (BAR_COUNT - 1);
        const x = (-1.6 + norm * 3.6) * scaleX;
        const envelope = Math.sin(norm * Math.PI);
        const wave =
          0.22 +
          0.65 *
            envelope *
            Math.abs(
              Math.sin(elapsed * 4.2 - norm * 6.5) *
                Math.cos(elapsed * 2.1 + norm * 3.0)
            );

        dummy.position.set(x, 0, 0);
        dummy.scale.set(1, Math.max(0.04, wave * visibility), 1);
        dummy.updateMatrix();
        barsRef.current.setMatrixAt(i, dummy.matrix);
        barsRef.current.setColorAt(i, barColors[i]);
      }
      barsRef.current.instanceMatrix.needsUpdate = true;
      if (barsRef.current.instanceColor) {
        barsRef.current.instanceColor.needsUpdate = true;
      }
    }

    if (particlesRef.current) {
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const seed = particleSeeds[i];
        const progress = (elapsed * seed.speed + seed.offset) % 1;
        const x = (-1.7 + progress * 3.8) * scaleX;
        const y =
          Math.sin(progress * Math.PI * 3 + elapsed * 2.5) * 0.32 +
          seed.ySpread;
        const z = seed.zSpread;

        const pScale =
          visibility * Math.sin(progress * Math.PI) * (isTablet ? 0.85 : 1.0);
        dummy.position.set(x, y, z);
        dummy.scale.setScalar(Math.max(0.001, pScale));
        dummy.updateMatrix();
        particlesRef.current.setMatrixAt(i, dummy.matrix);
      }
      particlesRef.current.instanceMatrix.needsUpdate = true;
    }

    if (barMatRef.current) {
      barMatRef.current.opacity = 0.85 * visibility;
    }
    if (particleMatRef.current) {
      particleMatRef.current.opacity = 0.9 * visibility;
    }
  });

  return (
    <group>
      <instancedMesh ref={barsRef} args={[null, null, BAR_COUNT]}>
        <boxGeometry args={[0.055, 1.0, 0.055]} />
        <meshBasicMaterial ref={barMatRef} transparent opacity={0} />
      </instancedMesh>

      <instancedMesh ref={particlesRef} args={[null, null, PARTICLE_COUNT]}>
        <sphereGeometry args={[0.032, 8, 8]} />
        <meshBasicMaterial
          ref={particleMatRef}
          color="#3B82F6"
          transparent
          opacity={0}
        />
      </instancedMesh>
    </group>
  );
}
