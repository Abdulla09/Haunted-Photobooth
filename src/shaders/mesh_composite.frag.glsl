#version 300 es
precision highp float;

// Composites a resolved (antialiased, premultiplied) mesh layer over the scene.

uniform sampler2D uLayer;
in vec2 vUv;
out vec4 outColor;

void main() {
  outColor = texture(uLayer, vUv);
}
