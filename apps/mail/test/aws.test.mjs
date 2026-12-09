/*
 * AWS Signature Version 4, against AWS's published test suite (the same credentials, date and requests), so a
 * request to SES is signed exactly as AWS checks it.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signRequest } from '../src/lib/aws.ts';

const creds = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'us-east-1' };
const now = new Date('2015-08-30T12:36:00Z');
const sign = (req) => signRequest(req, creds, 'service', { now, payloadHeader: false });

test('get-vanilla', async () => {
  const h = await sign({ method: 'GET', url: 'https://example.amazonaws.com/' });
  assert.equal(h.authorization, 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
  assert.equal(h['x-amz-date'], '20150830T123600Z');
});

test('get-vanilla-query-order-key-case: parameters are sorted', async () => {
  const h = await sign({ method: 'GET', url: 'https://example.amazonaws.com/?Param2=value2&Param1=value1' });
  assert.match(h.authorization, /Signature=b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500$/);
});

test('post-x-www-form-urlencoded: headers given are signed, and the body counts', async () => {
  const h = await sign({ method: 'POST', url: 'https://example.amazonaws.com/', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'Param1=value1' });
  assert.match(h.authorization, /SignedHeaders=content-type;host;x-amz-date, Signature=ff11897932ad3f4e8b18135d722051e5ac45fc38421b1da7b9d196a0fe09473a$/);
});

test('SES requests carry the payload hash, signed', async () => {
  const h = await signRequest({ method: 'GET', url: 'https://email.eu-west-1.amazonaws.com/v2/email/account' }, { ...creds, region: 'eu-west-1' }, 'ses', { now });
  assert.equal(h['x-amz-content-sha256'], 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.match(h.authorization, /Credential=AKIDEXAMPLE\/20150830\/eu-west-1\/ses\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
});
