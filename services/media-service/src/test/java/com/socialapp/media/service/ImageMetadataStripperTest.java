package com.socialapp.media.service;

import com.socialapp.common.exception.BadRequestException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.zip.CRC32;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ImageMetadataStripperTest {

    private static final String SECRET = "Nguyen Van A";

    // ---- fixtures ----

    private static byte[] encode(String format) throws IOException {
        BufferedImage image = new BufferedImage(4, 3, BufferedImage.TYPE_INT_RGB);
        image.setRGB(1, 1, 0xFF0000);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(image, format, out);
        return out.toByteArray();
    }

    /** Real PNG, optionally carrying tEXt/iTXt/eXIf/tIME chunks with the uploader's name. */
    static byte[] png(boolean withMetadata) throws IOException {
        byte[] plain = encode("png");
        if (!withMetadata) return plain;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(plain, 0, 33); // signature (8) + IHDR chunk (25)
        out.writeBytes(pngChunk("tEXt", ("Author\0" + SECRET).getBytes(StandardCharsets.ISO_8859_1)));
        out.writeBytes(pngChunk("iTXt", ("Description\0\0\0\0\0" + SECRET).getBytes(StandardCharsets.UTF_8)));
        out.writeBytes(pngChunk("eXIf", ("MM\0*" + SECRET).getBytes(StandardCharsets.ISO_8859_1)));
        out.writeBytes(pngChunk("tIME", new byte[]{0x07, (byte) 0xEA, 11, 23, 10, 0, 0}));
        out.write(plain, 33, plain.length - 33);
        return out.toByteArray();
    }

    private static byte[] pngChunk(String type, byte[] data) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.writeBytes(be32(data.length));
        byte[] typeBytes = type.getBytes(StandardCharsets.ISO_8859_1);
        out.writeBytes(typeBytes);
        out.writeBytes(data);
        CRC32 crc = new CRC32();
        crc.update(typeBytes);
        crc.update(data);
        out.writeBytes(be32((int) crc.getValue()));
        return out.toByteArray();
    }

    /** EXIF APP1 (little-endian) with Orientation=6, Artist and a GPS pointer, plus XMP, IPTC and a comment. */
    private static byte[] jpegWithMetadata() throws IOException {
        byte[] plain = encode("jpg");
        ByteArrayOutputStream tiff = new ByteArrayOutputStream();
        byte[] artist = (SECRET + "\0").getBytes(StandardCharsets.ISO_8859_1);
        tiff.writeBytes(new byte[]{'I', 'I', 0x2A, 0, 8, 0, 0, 0});
        tiff.writeBytes(le16(3));
        tiff.writeBytes(entry(0x0112, 3, 1, 6));                    // Orientation = 6 (rotate 90)
        tiff.writeBytes(entry(0x013B, 2, artist.length, 8 + 2 + 36 + 4)); // Artist -> offset after IFD
        tiff.writeBytes(entry(0x8825, 4, 1, 0));                    // GPS IFD pointer
        tiff.writeBytes(new byte[4]);
        tiff.writeBytes(artist);
        byte[] exif = concat("Exif\0\0".getBytes(StandardCharsets.ISO_8859_1), tiff.toByteArray());
        byte[] xmp = ("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>" + SECRET + "</x:xmpmeta>").getBytes(StandardCharsets.UTF_8);
        byte[] iptc = ("Photoshop 3.0\0" + SECRET).getBytes(StandardCharsets.ISO_8859_1);
        byte[] comment = SECRET.getBytes(StandardCharsets.ISO_8859_1);

        int afterApp0 = 2 + 2 + ((plain[4] & 0xFF) << 8 | plain[5] & 0xFF);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(plain, 0, afterApp0);
        out.writeBytes(segment(0xE1, exif));
        out.writeBytes(segment(0xE1, xmp));
        out.writeBytes(segment(0xED, iptc));
        out.writeBytes(segment(0xFE, comment));
        out.write(plain, afterApp0, plain.length - afterApp0);
        return out.toByteArray();
    }

    private static byte[] entry(int tag, int type, int count, int value) {
        return concat(le16(tag), le16(type), le32(count), le32(value));
    }

    private static byte[] segment(int marker, byte[] payload) {
        int length = payload.length + 2;
        return concat(new byte[]{(byte) 0xFF, (byte) marker, (byte) (length >> 8), (byte) length}, payload);
    }

    /** Real GIF with a comment extension, an XMP application extension and the NETSCAPE loop extension. */
    private static byte[] gifWithMetadata() throws IOException {
        byte[] plain = encode("gif");
        int flags = plain[10] & 0xFF;
        int afterHeader = 13 + ((flags & 0x80) != 0 ? 3 * (1 << ((flags & 0x07) + 1)) : 0);
        byte[] secret = SECRET.getBytes(StandardCharsets.ISO_8859_1);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(plain, 0, afterHeader);
        out.writeBytes(new byte[]{0x21, (byte) 0xFF, 11});
        out.writeBytes("NETSCAPE2.0".getBytes(StandardCharsets.ISO_8859_1));
        out.writeBytes(new byte[]{3, 1, 0, 0, 0});
        out.writeBytes(new byte[]{0x21, (byte) 0xFE, (byte) secret.length});
        out.writeBytes(secret);
        out.write(0);
        out.writeBytes(new byte[]{0x21, (byte) 0xFF, 11});
        out.writeBytes("XMP DataXMP".getBytes(StandardCharsets.ISO_8859_1));
        out.write(secret.length);
        out.writeBytes(secret);
        out.write(0);
        out.write(plain, afterHeader, plain.length - afterHeader);
        return out.toByteArray();
    }

    private static byte[] webpChunk(String type, byte[] data) {
        byte[] padded = data.length % 2 == 1 ? concat(data, new byte[1]) : data;
        return concat(type.getBytes(StandardCharsets.ISO_8859_1), le32(data.length), padded);
    }

    private static byte[] webp(byte[]... chunks) {
        byte[] body = concat(chunks);
        return concat("RIFF".getBytes(StandardCharsets.ISO_8859_1), le32(body.length + 4),
                "WEBP".getBytes(StandardCharsets.ISO_8859_1), body);
    }

    // ---- tests ----

    @Test
    void pngTextExifAndTimeChunksAreRemovedAndImageStillDecodes() throws IOException {
        byte[] stripped = ImageMetadataStripper.strip(png(true), "image/png");

        assertThat(latin1(stripped)).doesNotContain(SECRET, "tEXt", "iTXt", "eXIf", "tIME");
        assertThat(stripped).isEqualTo(png(false));
        assertThat(ImageIO.read(new ByteArrayInputStream(stripped)).getRGB(1, 1) & 0xFFFFFF).isEqualTo(0xFF0000);
    }

    @Test
    void jpegExifXmpIptcAndCommentsAreRemovedButOrientationSurvives() throws IOException {
        byte[] original = jpegWithMetadata();
        byte[] stripped = ImageMetadataStripper.strip(original, "image/jpeg");

        assertThat(latin1(original)).contains(SECRET);
        assertThat(latin1(stripped)).doesNotContain(SECRET, "xmpmeta", "Photoshop");
        assertThat(ImageIO.read(new ByteArrayInputStream(stripped))).isNotNull();
        // A rebuilt EXIF block carries only Orientation=6, big-endian.
        assertThat(latin1(stripped)).contains("Exif\0\0MM\0*");
        int exif = latin1(stripped).indexOf("Exif\0\0MM");
        assertThat(stripped[exif + 6 + 8 + 2 + 8 + 1]).isEqualTo((byte) 6);
        assertThat(stripped.length).isLessThan(original.length);
    }

    @Test
    void jpegWithoutOrientationGetsNoExifBlock() throws IOException {
        byte[] stripped = ImageMetadataStripper.strip(encode("jpg"), "image/jpeg");

        assertThat(latin1(stripped)).doesNotContain("Exif");
        assertThat(stripped).isEqualTo(encode("jpg"));
    }

    /** Progressive JPEG: several SOS scans with DHT/other segments between them. */
    private static byte[] progressiveJpeg() throws IOException {
        BufferedImage image = new BufferedImage(32, 24, BufferedImage.TYPE_INT_RGB);
        for (int y = 0; y < 24; y++) for (int x = 0; x < 32; x++) image.setRGB(x, y, (x * 8) << 16 | (y * 10) << 8 | 0x40);
        javax.imageio.ImageWriter writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        javax.imageio.ImageWriteParam param = writer.getDefaultWriteParam();
        param.setProgressiveMode(javax.imageio.ImageWriteParam.MODE_DEFAULT);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (var stream = ImageIO.createImageOutputStream(out)) {
            writer.setOutput(stream);
            writer.write(null, new javax.imageio.IIOImage(image, null, null), param);
        } finally {
            writer.dispose();
        }
        return out.toByteArray();
    }

    private static java.util.List<Integer> sosPositions(byte[] jpeg) {
        java.util.List<Integer> positions = new java.util.ArrayList<>();
        // 0xFF 0xDA cannot occur inside entropy-coded data (0xFF is always stuffed), so a plain search is exact.
        for (int i = 0; i + 1 < jpeg.length; i++) if ((jpeg[i] & 0xFF) == 0xFF && (jpeg[i + 1] & 0xFF) == 0xDA) positions.add(i);
        return positions;
    }

    @Test
    void multiScanJpegHasMetadataRemovedBetweenEveryScanAndAfterTheImage() throws IOException {
        byte[] plain = progressiveJpeg();
        java.util.List<Integer> scans = sosPositions(plain);
        assertThat(scans).hasSizeGreaterThan(2);
        byte[] xmp = ("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>" + SECRET + "</x:xmpmeta>").getBytes(StandardCharsets.UTF_8);
        byte[] iptc = ("Photoshop 3.0\0" + SECRET).getBytes(StandardCharsets.ISO_8859_1);
        byte[] comment = SECRET.getBytes(StandardCharsets.ISO_8859_1);
        int second = scans.get(1);
        int last = scans.get(scans.size() - 1);
        byte[] original = concat(
                java.util.Arrays.copyOfRange(plain, 0, second),
                segment(0xFE, comment), segment(0xE1, xmp),
                java.util.Arrays.copyOfRange(plain, second, last),
                segment(0xED, iptc),
                java.util.Arrays.copyOfRange(plain, last, plain.length),
                ("trailing " + SECRET).getBytes(StandardCharsets.ISO_8859_1));

        byte[] stripped = ImageMetadataStripper.strip(original, "image/jpeg");

        assertThat(latin1(original)).contains(SECRET);
        assertThat(latin1(stripped)).doesNotContain(SECRET, "xmpmeta", "Photoshop");
        // Only metadata was removed: every scan and coding segment is kept byte for byte.
        assertThat(stripped).isEqualTo(plain);
        BufferedImage expected = ImageIO.read(new ByteArrayInputStream(plain));
        BufferedImage decoded = ImageIO.read(new ByteArrayInputStream(stripped));
        assertThat(decoded.getRGB(17, 9)).isEqualTo(expected.getRGB(17, 9));
    }

    @Test
    void jpegWithRestartMarkersAndStuffedBytesInTheScanIsCopiedIntact() throws IOException {
        byte[] plain = encode("jpg");
        int sos = sosPositions(plain).get(0);
        int sosLength = (plain[sos + 2] & 0xFF) << 8 | plain[sos + 3] & 0xFF;
        int dataStart = sos + 2 + sosLength;
        // Scan data containing a stuffed 0xFF00 and an RST marker must not be mistaken for a segment.
        byte[] scan = {0x11, (byte) 0xFF, 0x00, 0x22, (byte) 0xFF, (byte) 0xD3, 0x33};
        byte[] crafted = concat(java.util.Arrays.copyOfRange(plain, 0, dataStart), scan,
                segment(0xFE, SECRET.getBytes(StandardCharsets.ISO_8859_1)), new byte[]{(byte) 0xFF, (byte) 0xD9});

        byte[] stripped = ImageMetadataStripper.strip(crafted, "image/jpeg");

        assertThat(stripped).isEqualTo(concat(java.util.Arrays.copyOfRange(plain, 0, dataStart), scan,
                new byte[]{(byte) 0xFF, (byte) 0xD9}));
    }

    @Test
    void jpegWhoseScanNeverEndsIsRejected() throws IOException {
        byte[] plain = encode("jpg");
        int eoi = plain.length - 2;

        assertThatThrownBy(() -> ImageMetadataStripper.strip(java.util.Arrays.copyOf(plain, eoi), "image/jpeg"))
                .isInstanceOf(BadRequestException.class);
    }

    @Test
    void gifCommentAndXmpAreRemovedButAnimationLoopIsKept() throws IOException {
        byte[] stripped = ImageMetadataStripper.strip(gifWithMetadata(), "image/gif");

        assertThat(latin1(stripped)).doesNotContain(SECRET, "XMP DataXMP").contains("NETSCAPE2.0");
        assertThat(ImageIO.read(new ByteArrayInputStream(stripped))).isNotNull();
    }

    @Test
    void webpExifAndXmpChunksAreRemovedAndFlagsCleared() {
        byte[] vp8x = {0x0C, 0, 0, 0, 3, 0, 0, 2, 0, 0};
        byte[] image = {1, 2, 3};
        byte[] original = webp(webpChunk("VP8X", vp8x), webpChunk("VP8L", image),
                webpChunk("EXIF", SECRET.getBytes(StandardCharsets.ISO_8859_1)),
                webpChunk("XMP ", SECRET.getBytes(StandardCharsets.ISO_8859_1)));

        byte[] stripped = ImageMetadataStripper.strip(original, "image/webp");

        byte[] expectedVp8x = vp8x.clone();
        expectedVp8x[0] = 0;
        assertThat(stripped).isEqualTo(webp(webpChunk("VP8X", expectedVp8x), webpChunk("VP8L", image)));
    }

    @ParameterizedTest
    @ValueSource(strings = {"image/png", "image/jpeg", "image/gif", "image/webp"})
    void bytesThatAreNotTheDeclaredFormatAreRejected(String contentType) {
        byte[] html = "<html><script>alert(1)</script></html>".getBytes(StandardCharsets.ISO_8859_1);

        assertThatThrownBy(() -> ImageMetadataStripper.strip(html, contentType)).isInstanceOf(BadRequestException.class);
    }

    @Test
    void truncatedImagesAreRejected() throws IOException {
        byte[] png = png(false);
        byte[] jpeg = encode("jpg");

        assertThatThrownBy(() -> ImageMetadataStripper.strip(java.util.Arrays.copyOf(png, png.length - 20), "image/png"))
                .isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> ImageMetadataStripper.strip(java.util.Arrays.copyOf(jpeg, 30), "image/jpeg"))
                .isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> ImageMetadataStripper.strip(new byte[0], "image/gif"))
                .isInstanceOf(BadRequestException.class);
    }

    @Test
    void videosAreNotHandledByTheImageStripper() {
        assertThat(ImageMetadataStripper.supports("video/mp4")).isFalse();
        assertThat(ImageMetadataStripper.supports("image/png")).isTrue();
    }

    // ---- byte helpers ----

    private static String latin1(byte[] bytes) {
        return new String(bytes, StandardCharsets.ISO_8859_1);
    }

    private static byte[] be32(int v) {
        return new byte[]{(byte) (v >>> 24), (byte) (v >> 16), (byte) (v >> 8), (byte) v};
    }

    private static byte[] le32(int v) {
        return new byte[]{(byte) v, (byte) (v >> 8), (byte) (v >> 16), (byte) (v >>> 24)};
    }

    private static byte[] le16(int v) {
        return new byte[]{(byte) v, (byte) (v >> 8)};
    }

    private static byte[] concat(byte[]... parts) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (byte[] part : parts) out.writeBytes(part);
        return out.toByteArray();
    }
}
