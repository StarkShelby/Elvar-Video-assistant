import React, { useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import VideoFrame3D from './VideoFrame3D';
import AudioWaveform3D from './AudioWaveform3D';
import TranscriptCards3D from './TranscriptCards3D';
import KnowledgeGraph3D from './KnowledgeGraph3D';

const CYCLE_SECONDS = 10.0;
const DUST_COUNT = 24;

function AmbientDust() {
  const dustRef = useRef();
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const seeds = useMemo(
    () =>
      Array.from({ length: DUST_COUNT }, (_, i) => ({
        x: ((i * 1.73) % 7) - 3.5,
        y: ((i * 1.19) % 3.2) - 1.6,
        z: -1.5 - (i % 4) * 0.4,
        speed: 0.25 + (i % 5) * 0.05,
        phase: i * 0.7,
      })),
    []
  );

  useFrame(({ clock }) => {
    if (!dustRef.current) return;
    const t = clock.getElapsedTime();
    for (let i = 0; i < DUST_COUNT; i++) {
      const s = seeds[i];
      dummy.position.set(
        s.x + Math.sin(t * s.speed + s.phase) * 0.15,
        s.y + Math.cos(t * s.speed + s.phase) * 0.12,
        s.z
      );
      dummy.scale.setScalar(0.018);
      dummy.updateMatrix();
      dustRef.current.setMatrixAt(i, dummy.matrix);
    }
    dustRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={dustRef} args={[null, null, DUST_COUNT]}>
      <sphereGeometry args={[1, 6, 6]} />
      <meshBasicMaterial color="#9298A5" transparent opacity={0.28} />
    </instancedMesh>
  );
}

function StageTracker({ onStageChange }) {
  const lastStageRef = useRef(-1);

  useFrame(({ clock }) => {
    if (!onStageChange) return;
    const u = (clock.getElapsedTime() % CYCLE_SECONDS) / CYCLE_SECONDS;
    let stage = 0;
    if (u >= 0.65) {
      stage = 3;
    } else if (u >= 0.4) {
      stage = 2;
    } else if (u >= 0.18) {
      stage = 1;
    }
    if (stage !== lastStageRef.current) {
      lastStageRef.current = stage;
      onStageChange(stage);
    }
  });

  return null;
}

export default function HeroAnimation({
  isVisible = true,
  isTablet = false,
  onStageChange,
}) {
  return (
    <Canvas
      dpr={[1, 1.5]}
      frameloop={isVisible ? 'always' : 'demand'}
      camera={{ position: [0, 0.1, 5.1], fov: 42 }}
      gl={{
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      }}
      className="w-full h-full"
    >
      <ambientLight intensity={0.75} />
      <pointLight position={[-3.5, 2, 3]} intensity={1.8} color="#8B5CF6" />
      <pointLight position={[3.5, -1.5, 3]} intensity={1.5} color="#3B82F6" />

      <AmbientDust />
      <VideoFrame3D isTablet={isTablet} />
      <AudioWaveform3D isTablet={isTablet} />
      <TranscriptCards3D isTablet={isTablet} />
      <KnowledgeGraph3D isTablet={isTablet} />
      <StageTracker onStageChange={onStageChange} />
    </Canvas>
  );
}
