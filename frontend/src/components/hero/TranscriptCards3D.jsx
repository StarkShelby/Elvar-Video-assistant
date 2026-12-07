import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { RoundedBox } from '@react-three/drei';
import * as THREE from 'three';

const CYCLE_SECONDS = 10.0;

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

const CARD_CONFIGS = [
  { pos: [-1.85, 0.35, -0.2], rot: [0, 0.18, 0.02], accent: '#8B5CF6', delay: 0.0 },
  { pos: [-0.6, -0.25, 0.25], rot: [0, 0.06, -0.02], accent: '#3B82F6', delay: 0.04 },
  { pos: [0.65, 0.3, 0.15], rot: [0, -0.08, 0.02], accent: '#8B5CF6', delay: 0.08 },
  { pos: [1.85, -0.2, -0.25], rot: [0, -0.18, -0.02], accent: '#3B82F6', delay: 0.12 },
];

export default function TranscriptCards3D({ isTablet = false }) {
  const groupRef = useRef();
  const cardRefs = useRef([]);

  const cardEdgeGeo = useMemo(() => {
    const box = new THREE.BoxGeometry(1.18, 1.42, 0.03);
    return new THREE.EdgesGeometry(box);
  }, []);

  useFrame(({ clock }) => {
    const elapsed = clock.getElapsedTime();
    const u = (elapsed % CYCLE_SECONDS) / CYCLE_SECONDS;

    // Stage 3: Transcription (0.38 -> 0.74)
    const baseVis =
      smoothstep(0.36, 0.48, u) * (1 - smoothstep(0.66, 0.78, u));

    CARD_CONFIGS.forEach((cfg, idx) => {
      const card = cardRefs.current[idx];
      if (!card) return;

      const cardVis = Math.max(
        0,
        Math.min(1, baseVis * smoothstep(0.36 + cfg.delay, 0.48 + cfg.delay, u))
      );

      const scaleFactor = (isTablet ? 0.82 : 1.0) * (0.8 + 0.2 * cardVis);
      card.scale.setScalar(cardVis > 0.01 ? scaleFactor : 0.001);
      card.position.set(
        cfg.pos[0] * (isTablet ? 0.82 : 1.0),
        cfg.pos[1] + Math.sin(elapsed * 1.3 + idx) * 0.05,
        cfg.pos[2]
      );
      card.visible = cardVis > 0.01;

      card.traverse((child) => {
        if (child.material && child.userData?.baseOpacity !== undefined) {
          child.material.opacity = child.userData.baseOpacity * cardVis;
        }
      });
    });
  });

  return (
    <group ref={groupRef}>
      {CARD_CONFIGS.map((cfg, idx) => (
        <group
          key={idx}
          ref={(el) => {
            cardRefs.current[idx] = el;
          }}
          rotation={cfg.rot}
        >
          {/* Translucent document panel */}
          <RoundedBox args={[1.16, 1.4, 0.03]} radius={0.05} smoothness={2}>
            <meshPhysicalMaterial
              color="#151923"
              transparent
              opacity={0.45}
              roughness={0.25}
              metalness={0.05}
              depthWrite={false}
              userData={{ baseOpacity: 0.45 }}
              onUpdate={(self) => {
                self.userData = { baseOpacity: 0.45 };
              }}
            />
          </RoundedBox>

          {/* Hairline border */}
          <lineSegments
            geometry={cardEdgeGeo}
            onUpdate={(self) => {
              self.userData = { baseOpacity: 0.65 };
            }}
          >
            <lineBasicMaterial color="#2F3546" transparent opacity={0.65} />
          </lineSegments>

          {/* Accent header bar */}
          <mesh
            position={[-0.24, 0.48, 0.025]}
            onUpdate={(self) => {
              self.userData = { baseOpacity: 0.9 };
            }}
          >
            <planeGeometry args={[0.46, 0.07]} />
            <meshBasicMaterial color={cfg.accent} transparent opacity={0.9} />
          </mesh>

          {/* Abstract text-like visual lines */}
          {[0.24, 0.06, -0.12, -0.3, -0.46].map((yPos, lineIdx) => {
            const width = lineIdx === 4 ? 0.52 : lineIdx % 2 === 0 ? 0.86 : 0.72;
            const xOffset = -0.43 + width / 2;
            return (
              <mesh
                key={lineIdx}
                position={[xOffset, yPos, 0.025]}
                onUpdate={(self) => {
                  self.userData = { baseOpacity: lineIdx === 0 ? 0.75 : 0.42 };
                }}
              >
                <planeGeometry args={[width, 0.045]} />
                <meshBasicMaterial
                  color={lineIdx === 0 ? '#F5F5F7' : '#9298A5'}
                  transparent
                  opacity={lineIdx === 0 ? 0.75 : 0.42}
                />
              </mesh>
            );
          })}
        </group>
      ))}
    </group>
  );
}
