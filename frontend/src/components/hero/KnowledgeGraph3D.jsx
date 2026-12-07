import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

const CYCLE_SECONDS = 10.0;
const NODE_COUNT = 18;

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export default function KnowledgeGraph3D({ isTablet = false }) {
  const groupRef = useRef();
  const nodesRef = useRef();
  const nodeMatRef = useRef();
  const lineMatRef = useRef();

  const dummy = useMemo(() => new THREE.Object3D(), []);

  // Deterministic, balanced 3D constellation of knowledge nodes
  const { nodePositions, nodeColors, nodeSizes, lineGeometry } = useMemo(() => {
    const positions = [];
    const colors = [];
    const sizes = [];
    const purple = new THREE.Color('#8B5CF6');
    const blue = new THREE.Color('#3B82F6');
    const white = new THREE.Color('#F5F5F7');

    for (let i = 0; i < NODE_COUNT; i++) {
      if (i === 0) {
        positions.push(new THREE.Vector3(0, 0, 0));
        colors.push(white);
        sizes.push(0.14);
      } else {
        const phi = Math.acos(1 - (2 * i) / NODE_COUNT);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        const r = i <= 6 ? 1.05 : 2.05;
        positions.push(
          new THREE.Vector3(
            r * Math.sin(phi) * Math.cos(theta) * 1.35,
            r * Math.cos(phi) * 0.72,
            r * Math.sin(phi) * Math.sin(theta) * 0.75
          )
        );
        colors.push(i % 2 === 0 ? purple : blue);
        sizes.push(i <= 6 ? 0.09 : 0.065);
      }
    }

    // Build sparse, clean connecting edges
    const edgeVerts = [];
    for (let i = 0; i < NODE_COUNT; i++) {
      for (let j = i + 1; j < NODE_COUNT; j++) {
        const dist = positions[i].distanceTo(positions[j]);
        if ((i === 0 && j <= 6) || (i > 0 && dist < 1.75)) {
          edgeVerts.push(
            positions[i].x,
            positions[i].y,
            positions[i].z,
            positions[j].x,
            positions[j].y,
            positions[j].z
          );
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(edgeVerts, 3));

    return {
      nodePositions: positions,
      nodeColors: colors,
      nodeSizes: sizes,
      lineGeometry: geo,
    };
  }, []);

  useFrame(({ clock }) => {
    const elapsed = clock.getElapsedTime();
    const u = (elapsed % CYCLE_SECONDS) / CYCLE_SECONDS;

    // Stage 4: Knowledge Generation (0.62 -> 0.96)
    const visibility =
      smoothstep(0.6, 0.72, u) * (1 - smoothstep(0.88, 0.98, u));

    if (groupRef.current) {
      const baseScale = isTablet ? 0.82 : 1.0;
      const expand = 0.7 + 0.3 * visibility;
      groupRef.current.scale.setScalar(baseScale * expand);
      groupRef.current.rotation.y = elapsed * 0.22;
      groupRef.current.rotation.x = Math.sin(elapsed * 0.35) * 0.08;
      groupRef.current.visible = visibility > 0.01;
    }

    if (nodesRef.current && visibility > 0.01) {
      for (let i = 0; i < NODE_COUNT; i++) {
        const p = nodePositions[i];
        const pulse = 1 + 0.12 * Math.sin(elapsed * 2.5 + i);
        dummy.position.copy(p);
        dummy.scale.setScalar(nodeSizes[i] * pulse);
        dummy.updateMatrix();
        nodesRef.current.setMatrixAt(i, dummy.matrix);
        nodesRef.current.setColorAt(i, nodeColors[i]);
      }
      nodesRef.current.instanceMatrix.needsUpdate = true;
      if (nodesRef.current.instanceColor) {
        nodesRef.current.instanceColor.needsUpdate = true;
      }
    }

    if (nodeMatRef.current) {
      nodeMatRef.current.opacity = 0.95 * visibility;
    }
    if (lineMatRef.current) {
      lineMatRef.current.opacity = 0.38 * visibility;
    }
  });

  return (
    <group ref={groupRef}>
      <instancedMesh ref={nodesRef} args={[null, null, NODE_COUNT]}>
        <sphereGeometry args={[1, 14, 14]} />
        <meshBasicMaterial ref={nodeMatRef} transparent opacity={0} />
      </instancedMesh>

      <lineSegments geometry={lineGeometry}>
        <lineBasicMaterial
          ref={lineMatRef}
          color="#8B5CF6"
          transparent
          opacity={0}
        />
      </lineSegments>
    </group>
  );
}
