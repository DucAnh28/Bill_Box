package app.ducanh.billbox;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertThrows;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import org.junit.Test;

public class SharedImageReaderTest {
    @Test
    public void acceptsExactRemainingSizeAndRejectsWholeOverflow() throws IOException {
        byte[] bytes = new byte[17000];
        bytes[16999] = 1;
        assertArrayEquals(bytes, SharedImageReader.read(new ByteArrayInputStream(bytes), bytes.length));
        assertThrows(IOException.class, () -> SharedImageReader.read(new ByteArrayInputStream(bytes), bytes.length - 1));
        assertThrows(IOException.class, () -> SharedImageReader.read(new ByteArrayInputStream(new byte[0]), 1));
    }
}
