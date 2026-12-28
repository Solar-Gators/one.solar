/**
 * What's around the car on a computer that draws without a graphics chip: a plain sky and a plain grey ground, as light as it is out.
 * The same outside as outside/world.js, which would take such a computer a second for every picture.
 */
export function makeWorld({ T, scene, sun, draw, car: { box, size } }) {
  const floor = new T.Mesh(new T.CircleGeometry(size * 9, 48), new T.MeshBasicMaterial({ toneMapped: false })), span = box.getSize(new T.Vector3());
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -span.y / 2 - 0.02;
  scene.add(floor);
  return {
    set(look) {
      const day = look?.day ?? 1;
      scene.background = new T.Color(0x0c1626).lerp(new T.Color(0xc9dcec), day);
      floor.material.color.set(0x20262e).lerp(new T.Color(0x9a9d9f), day);
      scene.environmentIntensity = 0.4 + 0.6 * day;
      sun.intensity = 0.3 + 1.1 * day;
      draw();
    },
    step: () => false,
    dispose() { floor.geometry.dispose(); floor.material.dispose(); },
  };
}
