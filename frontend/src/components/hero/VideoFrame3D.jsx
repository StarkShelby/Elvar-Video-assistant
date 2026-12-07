import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { RoundedBox } from '@react-three/drei';
import * as THREE from 'three';

const CYCLE_SECONDS = 10.0;

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export default function VideoFrame3D({ isTablet = false }) {
  const groupRef = useRef();
  const glassMatRef = useRef();
  const borderMatRef = useRef();
  const playMatRef = useRef();

  // Play triangle geometry
  const playGeometry = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(-0.22, -0.28);
    shape.lineTo(0.32, 0);
    shape.lineTo(-0.22, 0.28);
    shape.closePath();
    return new THREE.ShapeGeometry(shape);
  }, []);

  // Subtle purple outline ring geometry
  const borderGeometry = useMemo(() => {
    const box = new THREE.BoxGeometry(2.64, 1.54, 0.04);
    return new THREE.EdgesGeometry(box);
  }, []);

  useFrame(({ clock }) => {
    if (!groupRef.current) return;
    const u = (clock.getElapsedTime() % CYCLE_SECONDS) / CYCLE_SECONDS;

    // Visible primarily in Stage 1 (0.0 -> 0.30), smoothly fades out as waveform takes over,
    // and smoothly fades back in at the end of the loop (0.90 -> 1.0)
    const enter = smoothstep(0.0, 0.1, u);
    const exit = 1 - smoothstep(0.24, 0.42, u);
    const loopReturn = smoothstep(0.88, 1.0, u);
    const visibility = Math.max(enter * exit, loopReturn);

    const baseScale = isTablet ? 0.85 : 1.0;
    const targetScale = baseScale * (0.86 + 0.14 * visibility);
    groupRef.current.scale.setScalar(targetScale);

    // Position shifts slightly left during Stage 2 to feed the waveform
    const shiftX = -1.65 * smoothstep(0.12, 0.28, u) * (1 - smoothstep(0.85, 0.98, u));
    groupRef.current.position.set(
      shiftX,
      Math.sin(clock.getElapsedTime() * 1.4) * 0.06,
      0
    );
    groupRef.current.rotation.y =
      0.14 * Math.sin(clock.getElapsedTime() * 0.8) +
      0.18 * smoothstep(0.12, 0.28, u) * (1 - smoothstep(0.85, 0.98, u));

    if (glassMatRef.current) {
      glassMatRef.current.opacity = 0.28 * visibility;
    }
    if (borderMatRef.current) {
      borderMatRef.current.opacity = 0.85 * visibility;
    }
    if (playMatRef.current) {
      playMatRef.current.opacity = 0.92 * visibility;
    }
  });

  return (
    <group ref={groupRef}>
      {/* Translucent glass frame */}
      <RoundedBox args={[2.6, 1.5, 0.05]} radius={0.08} smoothness={3}>
        <meshPhysicalMaterial
          ref={glassMatRef}
          color="#151923"
          transparent
          opacity={0.28}
          roughness={0.18}
          metalness={0.1}
          transmission={0.35}
          depthWrite={false}
        />
      </RoundedBox>

      {/* Subtle purple outline */}
      <lineSegments geometry={borderGeometry}>
        <lineBasicMaterial
          ref={borderMatRef}
          color="#8B5CF6"
          transparent
          opacity={0.85}
        />
      </lineSegments>

      {/* Center play symbol */}
      <mesh geometry={playGeometry} position={[0.02, 0, 0.04]}>
        <meshBasicMaterial
          ref={playMatRef}
          color="#F5F5F7"
          transparent
          opacity={0.92}
        />
      </mesh>
    </group>
  );
}
