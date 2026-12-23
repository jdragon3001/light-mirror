const raw = import.meta.glob('../../engine/*.wgsl', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
export const SHADERS: Record<string, string> = {};
for (const [k, v] of Object.entries(raw)) SHADERS[k.split('/').pop()!.slice(0, -5)] = v;
for (const n of ['material', 'prep', 'sss', 'camera']) if (!SHADERS[n] || (new URLSearchParams(location.search).get('stubs') ?? '').split(',').includes(n)) SHADERS[n] = SHADERS[n + '_stub'] ?? SHADERS[n];
