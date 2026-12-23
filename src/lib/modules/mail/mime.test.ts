import { expect, it } from 'vitest';
import { decodeWords, fileName, parameters, parseMail, textPage } from './mime';

const bytes = (s: string) => new TextEncoder().encode(s.replace(/\n/g, '\r\n'));

it('reads a message with files', () => {
	const mail = parseMail(
		bytes(`From: =?utf-8?Q?J=C3=B8rn?= <j@example.com>
To: a@example.com,
 b@example.com
Subject: =?utf-8?B?SGnDqQ==?= =?utf-8?B?IHlvdQ==?=
Date: Tue, 1 Sep 2026 10:00:00 +0200 (CEST)
Content-Type: multipart/mixed; boundary="a b"

ignored
--a b
Content-Type: multipart/alternative; boundary=in

--in
Content-Type: text/plain; charset=iso-8859-1
Content-Transfer-Encoding: quoted-printable

caf=E9 =
ok
--in
Content-Type: text/html; charset=utf-8

<p>caf\u00e9</p>
--in--
--a b
Content-Type: application/pdf; name="x.pdf"
Content-Transfer-Encoding: base64
Content-Disposition: attachment; filename*0*=utf-8''r%C3%A9; filename*1=sum.pdf

aGVs
bG8=
--a b--
`)
	);
	expect([mail.subject, mail.from, mail.to, mail.date?.toISOString()]).toEqual(['Hi\u00e9 you', 'J\u00f8rn <j@example.com>', 'a@example.com, b@example.com', '2026-09-01T08:00:00.000Z']);
	expect([mail.text, mail.html]).toEqual(['caf\u00e9 ok', '<p>caf\u00e9</p>']);
	expect(mail.files.map((f) => [f.name, new TextDecoder().decode(f.bytes), f.inline])).toEqual([['r\u00e9sum.pdf', 'hello', false]]);
});
it('handles odd parts', () => {
	expect(parseMail(bytes('Subject: x\n\nhello')).text).toBe('hello');
	expect(() => parseMail(bytes('hello'))).toThrow();
	expect(decodeWords('=?utf-8?Q?a=C3?= =?utf-8?Q?=A9_b?= c')).toBe('a\u00e9 b c');
	expect(parameters('text/html; name="a;b.html"').params.name).toBe('a;b.html');
	expect(textPage('> <b>\nsee https://a.b/c?d=1&e. ok')).toBe('<span class="quote">&gt; &lt;b&gt;</span>\nsee <a href="https://a.b/c?d=1&amp;e">https://a.b/c?d=1&amp;e</a>. ok');
	const part = { type: 'image/png', bytes: new Uint8Array(), inline: false };
	expect(fileName({ ...part, name: '../../a:b.png' }, 0)).toBe('a_b.png');
	expect(fileName(part, 1)).toBe('file 2.png');
	expect(fileName({ ...part, name: 'cv\u202efdp.exe' }, 0)).toBe('cv_fdp.exe');
});
