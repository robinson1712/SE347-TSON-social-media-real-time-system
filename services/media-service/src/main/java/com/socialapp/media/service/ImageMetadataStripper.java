package com.socialapp.media.service;

import com.socialapp.common.exception.BadRequestException;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Set;

/**
 * Removes identifying metadata (EXIF camera/GPS/owner fields, XMP, IPTC,
 * comments, text chunks, timestamps) from still images before they are
 * stored. Pixel data is copied byte for byte; nothing is re-encoded.
 *
 * <p>The parser also checks that the bytes really are the declared format, so
 * a file whose content does not match its Content-Type is rejected instead of
 * being stored.
 *
 * <p>JPEG keeps only the EXIF orientation value (rebuilt as a minimal EXIF
 * block) so phone photos are not displayed rotated after stripping.
 */
public final class ImageMetadataStripper {

    private static final byte[] PNG_SIGNATURE = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'};
    private static final Set<String> PNG_METADATA_CHUNKS = Set.of("tEXt", "zTXt", "iTXt", "eXIf", "tIME");
    private static final Set<String> GIF_ALLOWED_APPLICATIONS = Set.of("NETSCAPE2.0", "ANIMEXTS1.0");

    private ImageMetadataStripper() {
    }

    /** Returns true when {@link #strip} understands this content type. */
    public static boolean supports(String contentType) {
        return contentType != null && Set.of("image/jpeg", "image/png", "image/gif", "image/webp").contains(contentType);
    }

    public static byte[] strip(byte[] data, String contentType) {
        try {
            return switch (contentType) {
                case "image/jpeg" -> jpeg(data);
                case "image/png" -> png(data);
                case "image/gif" -> gif(data);
                case "image/webp" -> webp(data);
                default -> throw new IllegalArgumentException("Unsupported image type");
            };
        } catch (IndexOutOfBoundsException | IllegalArgumentException e) {
            throw new BadRequestException("Image file is malformed or does not match " + contentType);
        }
    }

    // ---- JPEG ----

    private static byte[] jpeg(byte[] in) {
        require(in.length >= 4 && u8(in, 0) == 0xFF && u8(in, 1) == 0xD8, "not a JPEG");
        ByteArrayOutputStream out = new ByteArrayOutputStream(in.length);
        out.write(0xFF);
        out.write(0xD8);
        int orientation = 0;
        boolean orientationWritten = false;
        int pos = 2;
        while (true) {
            require(pos + 1 < in.length && u8(in, pos) == 0xFF, "bad JPEG marker");
            int marker = u8(in, pos + 1);
            if (marker == 0xFF) { // fill byte
                pos++;
                continue;
            }
            if (marker == 0xD9) { // EOI: anything appended after the image is dropped
                out.write(in, pos, 2);
                return out.toByteArray();
            }
            if (marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { // standalone markers
                out.write(in, pos, 2);
                pos += 2;
                continue;
            }
            int length = u16be(in, pos + 2);
            require(length >= 2 && pos + 2 + length <= in.length, "bad JPEG segment length");
            int segmentEnd = pos + 2 + length;
            if (marker == 0xE1) {
                int found = exifOrientation(in, pos + 4, segmentEnd);
                if (found > 0) orientation = found;
            }
            // Keep JFIF (APP0), ICC colour profile (APP2), Adobe colour transform (APP14) and all
            // non-APP coding segments; drop EXIF/XMP (APP1), IPTC (APP13), other APPn and comments.
            boolean app = marker >= 0xE0 && marker <= 0xEF;
            boolean keep = marker != 0xFE && (!app || marker == 0xE0 || marker == 0xE2 || marker == 0xEE);
            if (marker == 0xDA) {
                if (orientation > 1 && !orientationWritten) {
                    out.writeBytes(minimalExif(orientation));
                    orientationWritten = true;
                }
                // Start of scan: copy the header and its entropy-coded data, then keep parsing.
                // Progressive/multi-scan JPEGs carry more segments between scans (DHT, APPn,
                // COM...), so metadata is filtered all the way to EOI, not only before scan one.
                int dataEnd = entropyDataEnd(in, segmentEnd);
                out.write(in, pos, dataEnd - pos);
                pos = dataEnd;
                continue;
            }
            if (keep) {
                // Put the rebuilt orientation right after JFIF (APP0) or before the first other segment.
                if (marker != 0xE0 && orientation > 1 && !orientationWritten) {
                    out.writeBytes(minimalExif(orientation));
                    orientationWritten = true;
                }
                out.write(in, pos, 2 + length);
            }
            pos = segmentEnd;
        }
    }

    /**
     * Returns the position of the first real marker after entropy-coded data: 0xFF followed by
     * anything other than a stuffed zero (0xFF00) or a restart marker (RST0-RST7).
     */
    private static int entropyDataEnd(byte[] in, int pos) {
        while (true) {
            require(pos + 1 < in.length, "truncated JPEG scan");
            if (u8(in, pos) != 0xFF) {
                pos++;
                continue;
            }
            int next = u8(in, pos + 1);
            if (next == 0x00 || (next >= 0xD0 && next <= 0xD7)) {
                pos += 2;
            } else if (next == 0xFF) {
                pos++; // fill byte before a marker
            } else {
                return pos;
            }
        }
    }

    /** Reads tag 0x0112 from IFD0 of an APP1 "Exif" payload; 0 when absent or unreadable. */
    private static int exifOrientation(byte[] in, int start, int end) {
        try {
            if (end - start < 14 || !"Exif\0\0".equals(new String(in, start, 6, StandardCharsets.ISO_8859_1))) return 0;
            int tiff = start + 6;
            boolean little = in[tiff] == 'I' && in[tiff + 1] == 'I';
            if (!little && !(in[tiff] == 'M' && in[tiff + 1] == 'M')) return 0;
            long ifd = u32(in, tiff + 4, little);
            int ifdPos = tiff + (int) ifd;
            if (ifd < 8 || ifdPos + 2 > end) return 0;
            int entries = u16(in, ifdPos, little);
            for (int i = 0; i < entries; i++) {
                int entry = ifdPos + 2 + i * 12;
                if (entry + 12 > end) return 0;
                if (u16(in, entry, little) == 0x0112 && u16(in, entry + 2, little) == 3) {
                    int value = u16(in, entry + 8, little);
                    return value >= 1 && value <= 8 ? value : 0;
                }
            }
        } catch (IndexOutOfBoundsException ignored) {
            // Unreadable EXIF is simply dropped.
        }
        return 0;
    }

    /** APP1 segment holding a big-endian TIFF header and one IFD0 entry: Orientation. */
    private static byte[] minimalExif(int orientation) {
        byte[] payload = {
                'E', 'x', 'i', 'f', 0, 0,
                'M', 'M', 0, 0x2A, 0, 0, 0, 8,          // TIFF header, IFD0 at offset 8
                0, 1,                                    // one entry
                0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, (byte) orientation, 0, 0, // Orientation SHORT x1
                0, 0, 0, 0                               // no next IFD
        };
        byte[] segment = new byte[4 + payload.length];
        segment[0] = (byte) 0xFF;
        segment[1] = (byte) 0xE1;
        segment[2] = (byte) ((payload.length + 2) >> 8);
        segment[3] = (byte) (payload.length + 2);
        System.arraycopy(payload, 0, segment, 4, payload.length);
        return segment;
    }

    // ---- PNG ----

    private static byte[] png(byte[] in) {
        require(in.length >= 8 && Arrays.equals(Arrays.copyOf(in, 8), PNG_SIGNATURE), "not a PNG");
        ByteArrayOutputStream out = new ByteArrayOutputStream(in.length);
        out.write(in, 0, 8);
        int pos = 8;
        while (true) {
            long length = u32(in, pos, false);
            require(length <= in.length, "bad PNG chunk length");
            int total = 12 + (int) length;
            require(pos + total <= in.length, "truncated PNG chunk");
            String type = new String(in, pos + 4, 4, StandardCharsets.ISO_8859_1);
            if (!PNG_METADATA_CHUNKS.contains(type)) out.write(in, pos, total);
            pos += total;
            if (type.equals("IEND")) return out.toByteArray();
        }
    }

    // ---- GIF ----

    private static byte[] gif(byte[] in) {
        String header = new String(in, 0, 6, StandardCharsets.ISO_8859_1);
        require(header.equals("GIF87a") || header.equals("GIF89a"), "not a GIF");
        ByteArrayOutputStream out = new ByteArrayOutputStream(in.length);
        int flags = u8(in, 10);
        int pos = 13 + ((flags & 0x80) != 0 ? 3 * (1 << ((flags & 0x07) + 1)) : 0);
        require(pos <= in.length, "truncated GIF header");
        out.write(in, 0, pos);
        while (true) {
            int introducer = u8(in, pos);
            if (introducer == 0x3B) {
                out.write(0x3B);
                return out.toByteArray();
            }
            int start = pos;
            if (introducer == 0x2C) {
                int imageFlags = u8(in, pos + 9);
                pos += 10 + ((imageFlags & 0x80) != 0 ? 3 * (1 << ((imageFlags & 0x07) + 1)) : 0);
                pos += 1; // LZW minimum code size
                pos = skipSubBlocks(in, pos);
                out.write(in, start, pos - start);
            } else if (introducer == 0x21) {
                int label = u8(in, pos + 1);
                boolean keep = label != 0xFE;
                if (label == 0xFF) {
                    int size = u8(in, pos + 2);
                    String app = size >= 11 ? new String(in, pos + 3, 11, StandardCharsets.ISO_8859_1) : "";
                    keep = GIF_ALLOWED_APPLICATIONS.contains(app);
                }
                pos = skipSubBlocks(in, pos + 2);
                if (keep) out.write(in, start, pos - start);
            } else {
                throw new IllegalArgumentException("bad GIF block");
            }
        }
    }

    private static int skipSubBlocks(byte[] in, int pos) {
        while (true) {
            int size = u8(in, pos);
            pos += 1 + size;
            require(pos <= in.length, "truncated GIF data");
            if (size == 0) return pos;
        }
    }

    // ---- WebP ----

    private static byte[] webp(byte[] in) {
        require(in.length >= 12 && new String(in, 0, 4, StandardCharsets.ISO_8859_1).equals("RIFF")
                && new String(in, 8, 4, StandardCharsets.ISO_8859_1).equals("WEBP"), "not a WebP");
        long riffSize = u32(in, 4, true);
        require(riffSize + 8 <= in.length && riffSize >= 4, "bad WebP size");
        int end = (int) riffSize + 8;
        ByteArrayOutputStream body = new ByteArrayOutputStream(in.length);
        int pos = 12;
        while (pos < end) {
            require(pos + 8 <= end, "truncated WebP chunk");
            String type = new String(in, pos, 4, StandardCharsets.ISO_8859_1);
            long size = u32(in, pos + 4, true);
            long padded = size + (size & 1);
            require(pos + 8 + padded <= end, "truncated WebP chunk");
            int total = 8 + (int) padded;
            if (type.equals("VP8X")) {
                require(size >= 1, "bad VP8X chunk");
                byte[] chunk = Arrays.copyOfRange(in, pos, pos + total);
                chunk[8] &= (byte) ~0x0C; // clear EXIF (0x08) and XMP (0x04) flags
                body.writeBytes(chunk);
            } else if (!type.equals("EXIF") && !type.equals("XMP ")) {
                body.write(in, pos, total);
            }
            pos += total;
        }
        byte[] chunks = body.toByteArray();
        ByteArrayOutputStream out = new ByteArrayOutputStream(chunks.length + 12);
        out.writeBytes("RIFF".getBytes(StandardCharsets.ISO_8859_1));
        int newSize = chunks.length + 4;
        out.writeBytes(new byte[]{(byte) newSize, (byte) (newSize >> 8), (byte) (newSize >> 16), (byte) (newSize >>> 24)});
        out.writeBytes("WEBP".getBytes(StandardCharsets.ISO_8859_1));
        out.writeBytes(chunks);
        return out.toByteArray();
    }

    // ---- helpers ----

    private static void require(boolean condition, String message) {
        if (!condition) throw new IllegalArgumentException(message);
    }

    private static int u8(byte[] in, int pos) {
        return in[pos] & 0xFF;
    }

    private static int u16be(byte[] in, int pos) {
        return (u8(in, pos) << 8) | u8(in, pos + 1);
    }

    private static int u16(byte[] in, int pos, boolean little) {
        return little ? u8(in, pos) | (u8(in, pos + 1) << 8) : u16be(in, pos);
    }

    private static long u32(byte[] in, int pos, boolean little) {
        return little
                ? (u8(in, pos) | (u8(in, pos + 1) << 8) | (u8(in, pos + 2) << 16) | ((long) u8(in, pos + 3) << 24))
                : (((long) u8(in, pos) << 24) | (u8(in, pos + 1) << 16) | (u8(in, pos + 2) << 8) | u8(in, pos + 3));
    }
}
