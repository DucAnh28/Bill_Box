package app.ducanh.billbox;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

final class SharedImageReader {
    static final int MAX_BYTES = 10 * 1024 * 1024;

    static byte[] read(InputStream stream, int remaining) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[16 * 1024];
        int read;
        while ((read = stream.read(buffer)) != -1) {
            if (read > remaining - out.size()) throw new IOException("Shared images too large");
            out.write(buffer, 0, read);
        }
        if (out.size() == 0) throw new IOException("Empty image");
        return out.toByteArray();
    }
}
