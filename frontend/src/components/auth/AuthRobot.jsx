import React, { useEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { RoundedBox } from '@react-three/drei';
import * as THREE from 'three';

function RobotModel({ mood, reducedMotion }) {
  const head = useRef(null);
  const pupils = useRef([]);
  const chestLight = useRef(null);
  const { pointer } = useThree();
  const gaze = useRef(new THREE.Vector2());
  const blinkTimer = useRef(2.5);
  const blinkScale = useRef(1);

  useFrame((_, delta) => {
    if (!head.current) return;
    if (reducedMotion) {
      head.current.rotation.set(0, 0, 0);
      pupils.current.forEach((pupil) => {
        if (pupil) pupil.scale.y = 1;
      });
      return;
    }
    const shy = mood === 'shy';
    const thinking = mood === 'thinking';
    const targetX = shy ? 0 : pointer.x * 0.26;
    const targetY = shy ? -0.22 : pointer.y * 0.18;
    gaze.current.x = THREE.MathUtils.damp(gaze.current.x, targetX, 5, delta);
    gaze.current.y = THREE.MathUtils.damp(gaze.current.y, targetY, 5, delta);
    head.current.rotation.y = THREE.MathUtils.damp(
      head.current.rotation.y,
      gaze.current.x + (thinking ? 0.12 : 0),
      3,
      delta
    );
    head.current.rotation.x = THREE.MathUtils.damp(
      head.current.rotation.x,
      -gaze.current.y,
      3,
      delta
    );
    head.current.position.y = THREE.MathUtils.damp(
      head.current.position.y,
      mood === 'success' ? 0.08 : 0,
      3,
      delta
    );

    blinkTimer.current -= delta;
    if (blinkTimer.current <= 0) blinkTimer.current = 2.8 + Math.random() * 2.2;
    const closing = blinkTimer.current < 0.12 ? blinkTimer.current / 0.12 : 1;
    blinkScale.current = THREE.MathUtils.damp(blinkScale.current, closing, 20, delta);
    pupils.current.forEach((pupil) => {
      if (pupil) {
        pupil.position.x = gaze.current.x * 0.22;
        pupil.position.y = gaze.current.y * 0.18;
        pupil.scale.y = shy ? 0.04 : blinkScale.current;
      }
    });
    if (chestLight.current) {
      chestLight.current.intensity = mood === 'success' ? 3.2 : thinking ? 2 : 1.25;
      chestLight.current.color.set(mood === 'error' ? '#F28686' : '#7CD7FF');
    }
  });

  return (
    <group>
      <mesh position={[0, -0.62, 0]} castShadow>
        <capsuleGeometry args={[0.48, 0.56, 6, 16]} />
        <meshStandardMaterial color="#D8E0EB" metalness={0.72} roughness={0.24} />
      </mesh>
      <mesh position={[0, -0.61, 0.47]}>
        <circleGeometry args={[0.13, 32]} />
        <meshBasicMaterial color="#182A3A" />
      </mesh>
      <pointLight ref={chestLight} position={[0, -0.6, 0.72]} intensity={1.25} distance={1.7} color="#7CD7FF" />

      <group ref={head} position={[0, 0.36, 0]}>
        <RoundedBox args={[1.65, 1.38, 1.12]} radius={0.35} smoothness={5} castShadow>
          <meshStandardMaterial color="#E7EDF5" metalness={0.64} roughness={0.22} />
        </RoundedBox>
        <RoundedBox args={[1.32, 0.74, 0.18]} radius={0.24} smoothness={5} position={[0, -0.02, 0.55]}>
          <meshStandardMaterial color="#17202E" metalness={0.25} roughness={0.2} />
        </RoundedBox>
        {[-0.31, 0.31].map((x, index) => (
          <group key={x} position={[x, 0.02, 0.665]}>
            <mesh>
              <sphereGeometry args={[0.115, 24, 16]} />
              <meshBasicMaterial color="#B5ECFF" />
            </mesh>
            <mesh ref={(node) => { pupils.current[index] = node; }} position={[0, 0, 0.07]}>
              <sphereGeometry args={[0.062, 20, 14]} />
              <meshBasicMaterial color="#58C8FF" />
            </mesh>
            <mesh position={[-0.025, 0.035, 0.12]}>
              <sphereGeometry args={[0.018, 12, 12]} />
              <meshBasicMaterial color="white" />
            </mesh>
          </group>
        ))}
        <mesh position={[0, 0.72, 0]}>
          <cylinderGeometry args={[0.035, 0.05, 0.23, 12]} />
          <meshStandardMaterial color="#B7C7DA" metalness={0.8} roughness={0.2} />
        </mesh>
        <mesh position={[0, 0.86, 0]}>
          <sphereGeometry args={[0.075, 16, 12]} />
          <meshStandardMaterial color="#8B83FF" emissive="#6657DB" emissiveIntensity={1.2} />
        </mesh>
        {[-0.85, 0.85].map((x) => (
          <mesh key={x} position={[x, -0.03, 0]}>
            <sphereGeometry args={[0.13, 18, 14]} />
            <meshStandardMaterial color="#AAB8CA" metalness={0.75} roughness={0.25} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

function hasWebGL() {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext &&
      (canvas.getContext('webgl2') || canvas.getContext('webgl'))
    );
  } catch {
    return false;
  }
}

export default function AuthRobot({ mood = 'idle', isVisible = true }) {
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const [webglAvailable] = useState(() =>
    typeof window !== 'undefined' ? hasWebGL() : false
  );

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updatePreference = (event) => setReducedMotion(event.matches);
    preference.addEventListener('change', updatePreference);
    return () => preference.removeEventListener('change', updatePreference);
  }, []);

  if (!webglAvailable) {
    return (
      <div className="auth-robot-fallback" aria-hidden="true">
        <div className="auth-robot-fallback-head">
          <span />
          <span />
        </div>
        <div className="auth-robot-fallback-body" />
      </div>
    );
  }

  return (
    <Canvas
      dpr={[1, 1.25]}
      camera={{ position: [0, 0.05, 4.6], fov: 36 }}
      gl={{ antialias: false, alpha: true, powerPreference: 'low-power' }}
      frameloop={isVisible && !reducedMotion ? 'always' : 'demand'}
      aria-hidden="true"
    >
      <ambientLight intensity={1.2} />
      <directionalLight position={[-3, 4, 5]} intensity={2.2} />
      <pointLight position={[2, 1, 2]} intensity={1.4} color="#8B83FF" />
      <RobotModel mood={mood} reducedMotion={reducedMotion} />
    </Canvas>
  );
}
