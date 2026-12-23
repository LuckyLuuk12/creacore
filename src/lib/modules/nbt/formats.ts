/** What a structure can be exported as; the 3D viewer opens all of these. */
export const FORMATS = {
	glb: { label: 'glTF (.glb), with textures', name: 'glTF Model' },
	obj: { label: 'OBJ, with plain colours', name: 'OBJ Model' },
	ply: { label: 'PLY, with plain colours', name: 'PLY Model' },
	stl: { label: 'STL, shape only (3D printing)', name: 'STL Model' }
} as const;
export type Format = keyof typeof FORMATS;
