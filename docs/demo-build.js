/*
 * WonderWrap browser demo builder.
 * Packs a website into a signed Android APK, a portable Windows EXE or a ZIP
 * bundle without a server. ZIP checksums run on docs/wonderwrap-pack.wasm and
 * APK signing uses the browser's native WebCrypto API. The template APK, the
 * EXE launcher and the signing key are demo assets. Production builds should
 * use the WonderWrap CLI with your own name, icon and keystore.
 */
(function (root) {
  'use strict';

  var CHUNK_SIZE = 1024 * 1024;
  var DEMO_SIGNING_KEY = {
    pkcs8: 'MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC/8f5oyYJARm/lYesONEE+i773fd8a8dZElstErdGzJETA7G2237jU3i0IUjzHZh2Olf1UX/9p/fN9pfhvgQM9xRQWSQwIJj5dXdNcMBZrMsUXFqDhVszwva+glYxCix8WAQEqXONC6K645L5qzf8czpu3BFzGp8TliPWffDyGHjL8udoa8w6ekGp6cVGzQDFpdGzTFB2KC17MofTkAQpxhYBtOo3HvL3LcVqov7XVquQiSVq1xuKgKt4FhU7zSImaFov6fCI9mnPSd/Hd46dMFR88ckm0hICTxRoioDiKGsD829k3wVd6vNWn/OJMghZOGOy4bexaI9GBaHqhn68HAgMBAAECggEAUBh3rJtVzmN2IvZqwykcBrEC1bzBIjnDSyjPlo+f30ylogmmuLZ/ptg1W3ERqrVaZRsCtLhAWSbe+dINqt3fj+GSwb/mlOn8gTJ7Vc89M6tiYgGPzahOabEFvhFZj5UFOkXeCiLrtIprCn1tVh0ytP8kLElWO5FbkNrHgC80BFSQRrENAqJe3uTwUyFTsI/fVvB8en7w4QF/vHvUlo3gQIgTmdHFRDA10qJQET5HSJBp1a1Jo++sJbwjBzgA01qrN4Hyh2BoJo3wmkQHjDArlDOHaCQMkJ/AoPKTuJkxTSxP63GPCYMtz9kCDdPGYevafaM8zgVbqNroqJ6OFqVXtQKBgQD7QA01Jp4vrea2Cdo2+1P6pvTjFBgMc5NZLGhRD2nHMl6N8IyeRMFBryzoOarbiV8WN2YM+sMgBTsQrr3Sc76FJjrIoICrj7dVP2F2bfoDHLRyKJ7AI1QRwGYscbKlvNn699py0zRC2tPWRWGgKC9pBRuLASQEb8LFXElnHSuagwKBgQDDku49W/HkayFHvTyZZbHxTYnt9w/+KQrODfCt/PqwDOwv3QiPA58YprcfQGPlkyg0lpFJ9x5mmy1thDU4YlszzbVfj2f3ekZCpS+jDjlQpN3XTaeBh3NmLv/CHmMUD0s4Mq7EEoTD1GAlNbjZ6PQJuZ+3T4ByNCENArjuhVWCLQKBgQD2tBMD8JJ84LXcY1o4iJoSUaO94Ton58h0VC1uAsNry+KaXuvEcGCOvZJLyGwjOwT6DJWRAx1bsKcpn1tWbT5TAZHQ9ADD9M8gzqZFooFOUv4/5fDTWx0ufQwWceHn6cLkMkD2ZLo5NyOwjtnoZ+z9ov1DhXA3RwIpxo9wx2zMPwKBgGMXsWqZiaiIt2YX9fprUovHE9nk0s+ekADzgz1E7ugAxDNENS/xT803u5U0FOmfdEGhAKCPe3HVsmDJGgYln7xRwFJY4P69j5f5BngBnvzDbDvI9tRkgw4FRkVfDCh/z0b8NxzVnTt0AfsYiz6uD+hVix1gRN6Ylx52gKkqGbdJAoGBAOd07amknyWeLw/tVPNqLJXEgX2Bwb9xapo9snQ+U9WP59gl0fIi7q0gTgng8HdctT8UE3vbhryNBR+2jzeEGKHLhcoxEG53+rZEITkIILuF9dpp4EcXWbFWjfuUX1uZRjgVc0V1ew/kGn/65pchMj6aTnpp4rbzJ6Ago5fSbf9L',
    cert: 'MIIDlTCCAn2gAwIBAgIUfAq8Ybvyvme+DGINjvmm7j6KblswDQYJKoZIhvcNAQELBQAwWjEYMBYGA1UEAwwPV29uZGVyV3JhcCBEZW1vMRMwEQYDVQQLDApXb25kZXJXcmFwMRwwGgYDVQQKDBNUaGVXb25kZXJsYW5kU3R1ZGlvMQswCQYDVQQGEwJVUzAeFw0yNjEyMjMxMDM2NTBaFw0zNjEyMjAxMDM2NTBaMFoxGDAWBgNVBAMMD1dvbmRlcldyYXAgRGVtbzETMBEGA1UECwwKV29uZGVyV3JhcDEcMBoGA1UECgwTVGhlV29uZGVybGFuZFN0dWRpbzELMAkGA1UEBhMCVVMwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQC/8f5oyYJARm/lYesONEE+i773fd8a8dZElstErdGzJETA7G2237jU3i0IUjzHZh2Olf1UX/9p/fN9pfhvgQM9xRQWSQwIJj5dXdNcMBZrMsUXFqDhVszwva+glYxCix8WAQEqXONC6K645L5qzf8czpu3BFzGp8TliPWffDyGHjL8udoa8w6ekGp6cVGzQDFpdGzTFB2KC17MofTkAQpxhYBtOo3HvL3LcVqov7XVquQiSVq1xuKgKt4FhU7zSImaFov6fCI9mnPSd/Hd46dMFR88ckm0hICTxRoioDiKGsD829k3wVd6vNWn/OJMghZOGOy4bexaI9GBaHqhn68HAgMBAAGjUzBRMB0GA1UdDgQWBBS0vQ16I5NgeXaL5xqwd5Yf62FrhzAfBgNVHSMEGDAWgBS0vQ16I5NgeXaL5xqwd5Yf62FrhzAPBgNVHRMBAf8EBTADAQH/MA0GCSqGSIb3DQEBCwUAA4IBAQCvJO7GfoFJo21co3VqyOq3Nk0OmzqMtEiyzC+nG7xiEtOwJZKzJ6/M7AUYVd4UGN0oiD6AKs+xkZywFj3U9SIPXDkf9xyeLiXn7FJ9Yy9Ar0pa/pBeBOaUtahtBsqIE0e4QGqLQvtSGMDmMxkXB8yskYInx8cMZKafEEfSDBI/X3OuwuuHQI7nackO71XDt3DyAksYBKaLDlzhWAa3rR1U44GRbcDdbiV/5uiP63OGznyN43kcAGlCZPXaRcqLEEOFLSjLOBRz9wwRDtUEIwC6sorVRB51D4x7wiVLUc2Dsyhf4NbgOoft3MAKJQ8frODG83kwywFMhAWphk0afUFL',
    publicKey: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAv/H+aMmCQEZv5WHrDjRBPou+933fGvHWRJbLRK3RsyREwOxttt+41N4tCFI8x2YdjpX9VF//af3zfaX4b4EDPcUUFkkMCCY+XV3TXDAWazLFFxag4VbM8L2voJWMQosfFgEBKlzjQuiuuOS+as3/HM6btwRcxqfE5Yj1n3w8hh4y/LnaGvMOnpBqenFRs0AxaXRs0xQdigtezKH05AEKcYWAbTqNx7y9y3FaqL+11arkIklatcbioCreBYVO80iJmhaL+nwiPZpz0nfx3eOnTBUfPHJJtISAk8UaIqA4ihrA/NvZN8FXerzVp/ziTIIWThjsuG3sWiPRgWh6oZ+vBwIDAQAB'
  };

  var encoder = new TextEncoder();
  var decoder = new TextDecoder('utf-8');
  var crcTable = (function () {
    var table = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function toU8(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    return new Uint8Array(value);
  }

  function concat() {
    var total = 0;
    var i;
    for (i = 0; i < arguments.length; i++) total += arguments[i].length;
    var out = new Uint8Array(total);
    var offset = 0;
    for (i = 0; i < arguments.length; i++) {
      out.set(arguments[i], offset);
      offset += arguments[i].length;
    }
    return out;
  }

  function u16(value) {
    return new Uint8Array([value & 0xff, (value >>> 8) & 0xff]);
  }

  function u32(value) {
    return new Uint8Array([value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff]);
  }

  function u64(value) {
    var low = value >>> 0;
    var high = Math.floor(value / 0x100000000) >>> 0;
    return concat(u32(low), u32(high));
  }

  function lp(bytes) {
    return concat(u32(bytes.length), bytes);
  }

  function ascii(text) {
    return encoder.encode(text);
  }

  var wasmCrc32 = null;
  var WASM_SCRATCH = 1024;

  /** Load the WASM packer (CRC32) so ZIP checksums run as compiled code. */
  async function initWasm(url) {
    if (typeof root.WebAssembly === 'undefined' || typeof root.fetch !== 'function') return false;
    var response = await root.fetch(url || './wonderwrap-pack.wasm');
    if (!response.ok) throw new Error('Could not load the WASM packer (' + response.status + ').');
    var result = await root.WebAssembly.instantiate(await response.arrayBuffer());
    var exports = result.instance.exports;
    var memory = exports.memory;
    wasmCrc32 = function (data) {
      var end = WASM_SCRATCH + data.length;
      if (end > memory.buffer.byteLength) {
        memory.grow(Math.ceil((end - memory.buffer.byteLength) / 65536));
      }
      new Uint8Array(memory.buffer).set(data, WASM_SCRATCH);
      return exports.crc32(WASM_SCRATCH, data.length) >>> 0;
    };
    return true;
  }

  function jsCrc32(bytes) {
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function crc32(bytes) {
    bytes = toU8(bytes);
    return wasmCrc32 ? wasmCrc32(bytes) : jsCrc32(bytes);
  }

  function b64ToBytes(text) {
    var clean = String(text || '').replace(/\s+/g, '');
    var binary = atob(clean);
    var out = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }

  async function sha256(bytes) {
    var hash = await root.crypto.subtle.digest('SHA-256', bytes);
    return new Uint8Array(hash);
  }

  async function deflateRaw(bytes) {
    if (typeof root.CompressionStream === 'undefined') return null;
    try {
      var stream = new root.CompressionStream('deflate-raw');
      var writer = stream.writable.getWriter();
      writer.write(bytes);
      writer.close();
      var buffer = await new Response(stream.readable).arrayBuffer();
      return new Uint8Array(buffer);
    } catch (error) {
      return null;
    }
  }

  async function inflateRaw(bytes) {
    if (typeof root.DecompressionStream === 'undefined') {
      throw new Error('This browser cannot unpack deflated ZIP entries. Use a newer browser.');
    }
    var stream = new root.DecompressionStream('deflate-raw');
    var writer = stream.writable.getWriter();
    writer.write(bytes);
    writer.close();
    var buffer = await new Response(stream.readable).arrayBuffer();
    return new Uint8Array(buffer);
  }

  /** Read every file entry from a ZIP archive into memory. */
  async function readZip(bytes) {
    bytes = toU8(bytes);
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    function get16(offset) { return view.getUint16(offset, true); }
    function get32(offset) { return view.getUint32(offset, true); }
    if (bytes.length < 22) throw new Error('The APK template is not a valid ZIP archive.');
    var eocd = -1;
    var minOffset = Math.max(0, bytes.length - 22 - 65535);
    for (var i = bytes.length - 22; i >= minOffset; i--) {
      if (get32(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('The APK template is missing its ZIP end record.');
    var count = get16(eocd + 10);
    var cdSize = get32(eocd + 12);
    var cdOffset = get32(eocd + 16);
    if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      throw new Error('Zip64 APK templates are not supported.');
    }
    if (cdOffset + cdSize > bytes.length) throw new Error('The APK template is truncated.');
    var offset = cdOffset;
    var entries = [];
    for (var n = 0; n < count; n++) {
      if (offset + 46 > bytes.length || get32(offset) !== 0x02014b50) throw new Error('The APK template has a corrupt central directory.');
      var method = get16(offset + 10);
      var compSize = get32(offset + 20);
      var uncompSize = get32(offset + 24);
      var nameLen = get16(offset + 28);
      var extraLen = get16(offset + 30);
      var commentLen = get16(offset + 32);
      var localOffset = get32(offset + 42);
      var name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
      offset += 46 + nameLen + extraLen + commentLen;
      if (!name || name.charAt(name.length - 1) === '/') continue;
      if (localOffset + 30 > bytes.length || get32(localOffset) !== 0x04034b50) throw new Error('The APK template has a corrupt local header.');
      var localNameLen = get16(localOffset + 26);
      var localExtraLen = get16(localOffset + 28);
      var dataStart = localOffset + 30 + localNameLen + localExtraLen;
      if (dataStart + compSize > bytes.length) throw new Error('The APK template entry is truncated: ' + name);
      var compressed = bytes.subarray(dataStart, dataStart + compSize);
      var content;
      if (method === 0) content = compressed.slice();
      else if (method === 8) content = await inflateRaw(compressed);
      else throw new Error('The APK template uses an unsupported ZIP method: ' + method);
      if (uncompSize !== content.length) throw new Error('The APK template entry has a mismatched size: ' + name);
      entries.push({ name: name, bytes: content });
    }
    return entries;
  }

  function shouldStoreForApk(name) {
    return /\.(?:png|jpe?g|gif|webp|avif|ico|bmp|woff2?|mp4|webm|ogv|mp3|wav|ogg|zip|apk|aab|jar|dex)$/i.test(name) || name === 'resources.arsc';
  }

  function buildLocalHeader(nameBytes, method, crc, compSize, uncompSize, extraLen, extra) {
    var header = new Uint8Array(30);
    var view = new DataView(header.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0x0800, true);
    view.setUint16(8, method, true);
    view.setUint16(10, 0, true);
    view.setUint16(12, 0x5c21, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, compSize, true);
    view.setUint32(22, uncompSize, true);
    view.setUint16(26, nameBytes.length, true);
    view.setUint16(28, extraLen, true);
    return concat(header, nameBytes, extra);
  }

  function buildCentralEntry(nameBytes, method, crc, compSize, uncompSize, localOffset) {
    var header = new Uint8Array(46);
    var view = new DataView(header.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 20, true);
    view.setUint16(8, 0x0800, true);
    view.setUint16(10, method, true);
    view.setUint16(12, 0, true);
    view.setUint16(14, 0x5c21, true);
    view.setUint32(16, crc, true);
    view.setUint32(20, compSize, true);
    view.setUint32(24, uncompSize, true);
    view.setUint16(28, nameBytes.length, true);
    view.setUint16(30, 0, true);
    view.setUint16(32, 0, true);
    view.setUint16(34, 0, true);
    view.setUint16(36, 0, true);
    view.setUint32(38, 0, true);
    view.setUint32(42, localOffset, true);
    return concat(header, nameBytes);
  }

  function buildEocd(entryCount, cdSize, cdOffset) {
    var record = new Uint8Array(22);
    var view = new DataView(record.buffer);
    view.setUint32(0, 0x06054b50, true);
    view.setUint16(4, 0, true);
    view.setUint16(6, 0, true);
    view.setUint16(8, entryCount, true);
    view.setUint16(10, entryCount, true);
    view.setUint32(12, cdSize, true);
    view.setUint32(16, cdOffset, true);
    view.setUint16(20, 0, true);
    return record;
  }

  /** Compress and lay out ZIP entries, returning the raw sections. */
  async function layoutZip(files, options) {
    options = options || {};
    var localParts = [];
    var centralParts = [];
    var localSize = 0;
    var seen = Object.create(null);
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      var name = String(file.name || '').replace(/\\/g, '/').replace(/^\/+/, '');
      if (!name || seen[name]) continue;
      seen[name] = true;
      var content = toU8(file.bytes);
      var nameBytes = encoder.encode(name);
      var forceStore = options.forceStore ? options.forceStore(name) : false;
      var deflated = forceStore ? null : await deflateRaw(content);
      var method = 0;
      var payload = content;
      if (deflated && deflated.length < content.length) {
        method = 8;
        payload = deflated;
      }
      var crc = crc32(content);
      var extraLen = 0;
      var extra = new Uint8Array(0);
      if (options.align && method === 0) {
        var needed = (4 - ((localSize + 30 + nameBytes.length) % 4)) % 4;
        if (needed > 0) {
          extraLen = needed < 4 ? needed + 4 : needed;
          extra = new Uint8Array(extraLen);
          extra[0] = 0x35;
          extra[1] = 0xd9;
          extra[2] = (extraLen - 4) & 0xff;
          extra[3] = ((extraLen - 4) >>> 8) & 0xff;
        }
      }
      var localOffset = localSize;
      var localHeader = buildLocalHeader(nameBytes, method, crc, payload.length, content.length, extraLen, extra);
      localParts.push(localHeader, payload);
      localSize += localHeader.length + payload.length;
      centralParts.push(buildCentralEntry(nameBytes, method, crc, payload.length, content.length, localOffset));
    }
    var cdSize = 0;
    for (var c = 0; c < centralParts.length; c++) cdSize += centralParts[c].length;
    return {
      entryCount: files.length,
      localBytes: concat.apply(null, localParts),
      cdBytes: concat.apply(null, centralParts),
      cdSize: cdSize
    };
  }

  async function chunkDigest(sections, hash) {
    var pieces = [];
    var totalChunks = 0;
    for (var s = 0; s < sections.length; s++) {
      var section = sections[s];
      for (var offset = 0; offset < section.length; offset += CHUNK_SIZE) {
        var chunk = section.subarray(offset, Math.min(section.length, offset + CHUNK_SIZE));
        var prefix = new Uint8Array(5);
        prefix[0] = 0xa5;
        new DataView(prefix.buffer).setUint32(1, chunk.length, true);
        pieces.push(await hash(concat(prefix, chunk)));
        totalChunks++;
      }
    }
    var top = new Uint8Array(5 + totalChunks * 32);
    top[0] = 0x5a;
    new DataView(top.buffer).setUint32(1, totalChunks, true);
    for (var p = 0; p < pieces.length; p++) top.set(pieces[p], 5 + p * 32);
    return hash(top);
  }

  function decodeSignedDataFields(signedData) {
    var fields = {};
    var offset = 0;
    function readSequence() {
      var length = new DataView(signedData.buffer, signedData.byteOffset + offset, 4).getUint32(0, true);
      offset += 4;
      var content = signedData.subarray(offset, offset + length);
      offset += length;
      return content;
    }
    fields.digests = readSequence();
    fields.certificates = readSequence();
    fields.attributes = readSequence();
    return fields;
  }

  async function buildApk(templateBytes, webFiles, options) {
    options = options || {};
    var key = options.key || DEMO_SIGNING_KEY;
    var templateEntries = await readZip(templateBytes);
    var template = templateEntries.filter(function (entry) {
      if (entry.name.indexOf('assets/www/') === 0) return false;
      if (entry.name.indexOf('META-INF/') === 0) return false;
      return true;
    });
    var seen = Object.create(null);
    var files = [];
    template.forEach(function (entry) { seen[entry.name] = true; files.push(entry); });
    webFiles.forEach(function (file) {
      var name = 'assets/www/' + String(file.name || '').replace(/^\/+/, '');
      if (seen[name]) return;
      seen[name] = true;
      files.push({ name: name, bytes: toU8(file.bytes) });
    });

    var layout = await layoutZip(files, {
      align: true,
      forceStore: function (name) { return name.indexOf('assets/www/') === 0 && shouldStoreForApk(name.slice(12)) || name === 'resources.arsc'; }
    });

    var digestEocd = buildEocd(layout.entryCount, layout.cdSize, layout.localBytes.length);
    var digest = await chunkDigest([layout.localBytes, layout.cdBytes, digestEocd], sha256);

    var digestRecord = concat(u32(0x0103), lp(digest));
    var digestsField = lp(lp(digestRecord));
    var certBytes = b64ToBytes(key.cert);
    var certificatesField = lp(lp(certBytes));
    var attributesField = u32(0); // no additional attributes
    var signedData = concat(digestsField, certificatesField, attributesField);

    var cryptoKey = await root.crypto.subtle.importKey(
      'pkcs8',
      b64ToBytes(key.pkcs8),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign']
    );
    var signature = new Uint8Array(await root.crypto.subtle.sign('RSASSA-PKCS1-v1_5', cryptoKey, signedData));
    var signatureRecord = concat(u32(0x0103), lp(signature));
    var signaturesField = lp(lp(signatureRecord));
    var publicKey = b64ToBytes(key.publicKey);
    var signer = concat(lp(signedData), signaturesField, lp(publicKey));
    var v2Value = lp(lp(signer));

    var pair = concat(u64(4 + v2Value.length), u32(0x7109871a), v2Value);
    var blockSize = pair.length + 8 + 16;
    var signingBlock = concat(u64(blockSize), pair, u64(blockSize), ascii('APK Sig Block 42'));

    var finalCdOffset = layout.localBytes.length + signingBlock.length;
    var eocd = buildEocd(layout.entryCount, layout.cdSize, finalCdOffset);
    return concat(layout.localBytes, signingBlock, layout.cdBytes, eocd);
  }

  async function buildZip(files, options) {
    options = options || {};
    var layout = await layoutZip(files, {
      align: false,
      forceStore: options.store ? function (name) { return options.store(name); } : function (name) {
        return /\.(?:png|jpe?g|gif|webp|avif|ico|woff2?|mp4|webm|mp3|wav|ogg|zip)$/i.test(name);
      }
    });
    var eocd = buildEocd(layout.entryCount, layout.cdSize, layout.localBytes.length);
    return concat(layout.localBytes, layout.cdBytes, eocd);
  }

  async function buildExe(templateBytes, webFiles) {
    var zip = await buildZip(webFiles);
    return concat(toU8(templateBytes), ascii('WWPAYLOADv1!!'), zip);
  }

  root.WonderWrapBuild = {
    DEMO_SIGNING_KEY: DEMO_SIGNING_KEY,
    buildApk: buildApk,
    buildExe: buildExe,
    buildZip: buildZip,
    readZip: readZip,
    crc32: crc32,
    initWasm: initWasm,
    toU8: toU8,
    concat: concat,
    b64ToBytes: b64ToBytes
  };
})(typeof window !== 'undefined' ? window : globalThis);
