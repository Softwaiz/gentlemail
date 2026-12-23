/* Contacts in files: what Gmail, Outlook, phones and our own exports write is read as the same people. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { csvContact, csvTitles, readContactFile, vcard } from "../src/lib/contacts/files.ts";

const bytes = (text) => new TextEncoder().encode(text).buffer;
const read = (text) => readContactFile(bytes(text));
const fails = (text, kind) => assert.throws(() => read(text), (e) => e.kind === kind);
const ada = { name: "Ada Marie Lopez", emails: ["ada@acme.test", "ada@home.test"], phone: "+33 6 12 34 56 78", company: "Acme, Inc", note: "Met in Lyon\nLikes tea" };

describe("CSV", () => {
  test("Gmail", () => {
    const title = "First Name,Middle Name,Last Name,Phonetic First Name,Name Prefix,File As,Organization Name,Organization Title,Birthday,Notes,Photo,Labels,E-mail 1 - Label,E-mail 1 - Value,E-mail 2 - Label,E-mail 2 - Value,Phone 1 - Label,Phone 1 - Value,Phone 2 - Label,Phone 2 - Value";
    const row = 'Ada,Marie,Lopez,,,,"Acme, Inc",CTO,,"Met in Lyon\nLikes tea",https://photo.test/x,* myContacts,* Work,Ada@acme.test,Home,ada@home.test,Mobile,+33 6 12 34 56 78,,';
    assert.deepEqual(read(`${title}\n${row}\n`), [ada]);
  });

  test("Gmail before 2024, several values in one cell", () => {
    const title = "Name,Given Name,Additional Name,Family Name,Notes,Group Membership,E-mail 1 - Type,E-mail 1 - Value,Phone 1 - Type,Phone 1 - Value,Organization 1 - Type,Organization 1 - Name";
    const row = "Bob Ray,Bob,,Ray,,* myContacts,* ,bob@a.test ::: bob@b.test,Work,01 ::: 02,,Ray & Co";
    assert.deepEqual(read(`${title}\n${row}`), [{ name: "Bob Ray", emails: ["bob@a.test", "bob@b.test"], phone: "01", company: "Ray & Co", note: "02" }]);
  });

  test("Outlook, the mobile first, the other phones in the note, no fax", () => {
    const title = '"First Name","Middle Name","Last Name","Company","Department","Business Fax","Business Phone","Mobile Phone","E-mail Address","E-mail Type","E-mail Display Name","E-mail 2 Address","Notes"';
    const row = '"Ada","","Lopez","Acme","R&D","99","01","06","ada@acme.test","SMTP","Ada Lopez (ada@acme.test)","ada@home.test","Hi"';
    assert.deepEqual(read(`${title}\r\n${row}\r\n`), [{ name: "Ada Lopez", emails: ["ada@acme.test", "ada@home.test"], phone: "06", company: "Acme", note: "Hi\n01" }]);
  });

  test("Outlook in French: semicolons, and an older encoding", () => {
    const text = "Prénom;Nom;Société;Tél. mobile;Téléphone (bureau);Adresse de messagerie;Remarques\nÉlodie;Martin;Café;06;01;elodie@x.test;\n";
    const latin = Uint8Array.from(text, (c) => c.charCodeAt(0)).buffer;
    assert.deepEqual(readContactFile(latin), [{ name: "Élodie Martin", emails: ["elodie@x.test"], phone: "06", company: "Café", note: "01" }]);
  });

  test("a bad address is left out, and a person twice in the file comes once", () => {
    assert.deepEqual(read("Name,Email,Phone\nAda,not an address,\nBob,bob@x.test,\nBobby,BOB@x.test,06\nCleo,,01 02\nCleo,,0102\n,,\n").map((p) => [p.name, p.emails, p.phone]), [
      ["Ada", [], ""],
      ["Bob", ["bob@x.test"], "06"],
      ["Cleo", [], "01 02"],
    ]);
  });

  test("what can't be read says why", () => {
    fails("", "empty");
    fails("Name,Email\n", "empty");
    fails("Colour,Size\nred,3\n", "columns");
    fails('Name,Email\n"Ada,ada@x.test\n', "unreadable");
    fails(`Email\n${Array.from({ length: 10_001 }, (_, i) => `a${i}@x.test`).join("\n")}`, "big");
  });
});

describe("vCard", () => {
  test("an iPhone's: labels, folded lines, a photo", () => {
    const text = [
      "BEGIN:VCARD", "VERSION:3.0", "PRODID:-//Apple Inc.//iPhone OS 18//EN", "N:Lopez;Ada;Marie;;", "FN:Ada Marie Lopez", "ORG:Acme\\, Inc;R&D",
      "item1.EMAIL;type=INTERNET;type=pref:ada@acme.test", "item1.X-ABLabel:_$!<Work>!$_", "EMAIL;type=HOME:ada@home.test",
      "TEL;type=HOME,FAX:99", "TEL;type=CELL;type=VOICE:+33 6 12 34 56 78", "NOTE:Met in Ly", " on\\nLikes tea", "PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSk", " ZJRg==", "END:VCARD", "",
    ].join("\r\n");
    assert.deepEqual(read(text), [ada]);
  });

  test("an old phone's, in quoted-printable; 4.0, with tel: and quotes; no FN", () => {
    const old = "BEGIN:VCARD\nVERSION:2.1\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=4D=61rtin;=C3=89lo=\ndie;;;\nTEL;CELL:06\nEND:VCARD\n";
    const four = 'BEGIN:VCARD\nVERSION:4.0\nFN:Zed\nTEL;VALUE=uri;LABEL="Office: main":tel:+33-1\nEMAIL:zed@x.test\nEND:VCARD\n';
    assert.deepEqual(read(old + four).map((p) => [p.name, p.phone, p.emails]), [["Élodie Martin", "06", []], ["Zed", "+33-1", ["zed@x.test"]]]);
  });
});

describe("what we export is read back the same", () => {
  const people = [ada, { name: "=SUM(1)", emails: ["-x@y.test"], phone: "", company: "@acme", note: "'quoted'; a, b\\c" }, { name: "Élodie", emails: [], phone: "06", company: "", note: "é".repeat(200) }];
  test("as CSV, where a spreadsheet runs nothing", () => {
    const csv = csvTitles(2) + people.map((p) => csvContact(p, 2)).join("");
    assert.deepEqual(read(csv), people);
    assert.match(csv, /"'=SUM\(1\)"/);
    assert.match(csv, /"\+33 6 12 34 56 78"/);
  });
  test("as vCard, its lines at most 75 bytes", () => {
    const text = people.map(vcard).join("");
    assert.deepEqual(read(text), people);
    for (const line of text.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, line);
  });
});

test("a big CSV is read: only the number of people is limited", () => {
  const csv = (n, note) => new TextEncoder().encode(`Name,Email,Notes\n${Array.from({ length: n }, (_, i) => `P ${i},p${i}@x.test,${note}`).join("\n")}`).buffer;
  const heavy = csv(6000, "n".repeat(1000));
  assert.ok(heavy.byteLength > 5.5 * 1024 * 1024);
  assert.equal(readContactFile(heavy).length, 6000);
  assert.throws(() => readContactFile(csv(10_001, "")), { kind: "big" });
});
