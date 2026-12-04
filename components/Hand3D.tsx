"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

type Props = { tone?: string; energy?: number; width?: number; height?: number };

/** A dark, stylized 3D "I love you" hand (index, pinky and thumb extended). */
export default function Hand3D({ tone = "#ffffff", energy = 0, width = 110, height = 130 }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef({ tone, energy });

  useEffect(() => {
    live.current = { tone, energy };
  }, [tone, energy]);

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, width / height, 0.1, 50);
    camera.position.set(0, 0.5, 11);
    camera.lookAt(0, 0.45, 0);

    const skin = new THREE.MeshStandardMaterial({ color: 0x222224, roughness: 0.42, metalness: 0.15 });
    const geoms: THREE.BufferGeometry[] = [];
    const add = (g: THREE.BufferGeometry, parent: THREE.Object3D) => {
      geoms.push(g);
      const m = new THREE.Mesh(g, skin);
      parent.add(m);
      return m;
    };

    const hand = new THREE.Group();
    scene.add(hand);

    // palm
    add(new RoundedBoxGeometry(1.9, 1.7, 1.0, 6, 0.42), hand);

    // cuff
    const cuff = new THREE.Group();
    cuff.position.set(0, -1.45, 0);
    add(new THREE.CylinderGeometry(0.82, 0.82, 0.62, 40), cuff);
    for (const y of [-0.31, 0.31]) {
      const ring = add(new THREE.TorusGeometry(0.82, 0.12, 20, 48), cuff);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = y;
    }
    cuff.scale.z = 0.85;
    hand.add(cuff);

    // raised fingers: index (left) and pinky (right)
    const finger = (x: number, len: number, tilt: number, r = 0.29) => {
      const g = new THREE.Group();
      g.position.set(x, 0.6, 0);
      g.rotation.z = tilt;
      const m = add(new THREE.CapsuleGeometry(r, len, 12, 24), g);
      m.position.y = len / 2 + r * 0.6;
      hand.add(g);
    };
    finger(-0.6, 1.25, 0.2);
    finger(0.62, 1.1, -0.2, 0.27);

    // curled middle + ring fingers (show as two rounded knuckles toward the viewer)
    for (const x of [-0.27, 0.27]) {
      const g = new THREE.Group();
      g.position.set(x, 0.45, 0.5);
      const m = add(new THREE.CapsuleGeometry(0.29, 0.55, 12, 24), g);
      m.scale.z = 0.85;
      hand.add(g);
    }

    // thumb extended outward (the third finger of the "I love you" sign)
    const thumb = new THREE.Group();
    thumb.position.set(0.75, -0.35, 0.2);
    thumb.rotation.z = -1.0;
    thumb.rotation.x = 0.15;
    const tm = add(new THREE.CapsuleGeometry(0.28, 0.75, 12, 24), thumb);
    tm.position.y = 0.55;
    hand.add(thumb);

    hand.position.y = -0.25;

    // lighting: dark, with a cool-white key and a toned rim
    scene.add(new THREE.HemisphereLight(0x8890a0, 0x050505, 0.55));
    const key = new THREE.DirectionalLight(0xdfe6ff, 1.6);
    key.position.set(-3, 5, 6);
    scene.add(key);
    const rimA = new THREE.PointLight(0xffffff, 0, 30);
    rimA.position.set(4, 2, -3);
    const rimB = new THREE.PointLight(0xffffff, 0, 30);
    rimB.position.set(-4, 1, -3);
    scene.add(rimA, rimB);

    const color = new THREE.Color();
    let smooth = 0;
    let raf = 0;
    const t0 = performance.now();
    const loop = () => {
      const t = (performance.now() - t0) / 1000;
      smooth += (live.current.energy - smooth) * 0.06;
      hand.rotation.y = Math.sin(t * 0.6) * 0.55;
      hand.rotation.x = Math.sin(t * 0.4) * 0.06;
      hand.position.y = -0.25 + Math.sin(t * 1.1) * 0.05;
      color.set(live.current.tone);
      rimA.color.copy(color);
      rimB.color.copy(color);
      const breathe = 0.5 + 0.5 * Math.sin(t * 1.7);
      const power = 14 + breathe * 10 + smooth * 40;
      rimA.intensity = power;
      rimB.intensity = power * 0.8;
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      geoms.forEach((g) => g.dispose());
      skin.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [width, height]);

  return <div ref={host} style={{ width, height, lineHeight: 0 }} />;
}
