/** An SVG as a PNG picture, `scale` times as large (less when it would not fit a canvas). */
export async function svgToPng(svg: string, width: number, height: number, scale = 2, background?: string): Promise<Blob> {
	const by = Math.min(scale, 8000 / width, 8000 / height);
	const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(width * by));
		canvas.height = Math.max(1, Math.round(height * by));
		const context = canvas.getContext('2d')!;
		if (background) {
			context.fillStyle = background;
			context.fillRect(0, 0, canvas.width, canvas.height);
		}
		context.drawImage(image, 0, 0, canvas.width, canvas.height);
		const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
		if (!blob) throw new Error('The picture is too large');
		return blob;
	} finally {
		URL.revokeObjectURL(url);
	}
}
