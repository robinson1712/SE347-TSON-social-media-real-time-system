package com.socialapp.media.config;
import com.socialapp.media.privatecontent.PrivateBucketInitializer;
import com.socialapp.media.repository.MediaFileRepository;
import com.socialapp.media.storage.ObjectStorageClient;
import com.socialapp.media.entity.MediaPurpose;
import org.junit.jupiter.api.Test;
import java.net.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
class PrivateBucketInitializerTest {
    @Test void rejectsPublicBucketAndLegacyRowsBeforeCutover() {
        var storage=mock(ObjectStorageClient.class);var repository=mock(MediaFileRepository.class);
        assertThatThrownBy(()->new PrivateBucketInitializer(storage,repository,"same-bucket","same-bucket","http://localhost").run(null))
            .isInstanceOf(IllegalStateException.class);
        when(repository.countByPurposeAndStorageBucketIsNull(MediaPurpose.POST)).thenReturn(1L);
        assertThatThrownBy(()->new PrivateBucketInitializer(storage,repository,"private-bucket","public-bucket","http://localhost").run(null))
            .isInstanceOf(IllegalStateException.class).hasMessageContaining("migrated");
        verifyNoInteractions(storage);
    }
    @Test void probesAnonymousAccessAndRejectsReadableOrRedirectedObjects() throws Exception {
        for(int status:new int[]{200,206,302,403,404}) {
            var server=com.sun.net.httpserver.HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
            server.createContext("/",e->{
                if(e.getRequestURI().getPath().startsWith("/public-bucket/")){e.sendResponseHeaders(200,1);e.getResponseBody().write(new byte[]{1});}
                else e.sendResponseHeaders(status,-1);
                e.close();});server.start();
            var storage=mock(ObjectStorageClient.class);var repository=mock(MediaFileRepository.class);
            try {
                var init=new PrivateBucketInitializer(storage,repository,"private-bucket","public-bucket","http://127.0.0.1:"+server.getAddress().getPort());
                if(status==403 || status==404) assertThatCode(()->init.run(null)).doesNotThrowAnyException();
                else assertThatThrownBy(()->init.run(null)).isInstanceOf(IllegalStateException.class);
                verify(storage).removeObject(eq("private-bucket"),startsWith("privacy-probe/"));
            } finally {server.stop(0);}
        }
    }
    @Test void wrongPublicEndpointAlways404CannotProvePrivateBucket() throws Exception {
        var server=com.sun.net.httpserver.HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/",e->{e.sendResponseHeaders(404,-1);e.close();});server.start();
        try {
            var init=new PrivateBucketInitializer(mock(ObjectStorageClient.class),mock(MediaFileRepository.class),
                "private-bucket","public-bucket","http://127.0.0.1:"+server.getAddress().getPort());
            assertThatThrownBy(()->init.run(null)).isInstanceOf(IllegalStateException.class).hasMessageContaining("Public delivery endpoint");
        } finally {server.stop(0);}
    }

    @Test void migrationPointingAtPublicBucketCannotPassCutover() {
        var storage=mock(ObjectStorageClient.class);var repo=mock(MediaFileRepository.class);
        when(repo.countByPurposeAndStorageBucketNot(MediaPurpose.POST,"private-bucket")).thenReturn(1L);
        assertThatThrownBy(()->new PrivateBucketInitializer(storage,repo,"private-bucket","public-bucket","http://localhost").run(null))
            .isInstanceOf(IllegalStateException.class).hasMessageContaining("migrated");
        verifyNoInteractions(storage);
    }

    @Test void acceptsOnlyExplicitSupabaseMissingBucketErrorsForHttp400() throws Exception {
        record Probe(int status, String body, boolean accepted) {}
        for (var probe : java.util.List.of(
                new Probe(400, "{\"statusCode\":\"404\",\"error\":\"Bucket not found\",\"message\":\"Bucket not found\",\"code\":\"NoSuchBucket\"}", true),
                new Probe(400, "not json", false),
                new Probe(400, "{\"statusCode\":\"404\",\"code\":\"InvalidRequest\"}", false),
                new Probe(400, "{\"statusCode\":\"403\",\"code\":\"NoSuchBucket\"}", false),
                new Probe(500, "{\"statusCode\":\"404\",\"error\":\"Bucket not found\",\"message\":\"Bucket not found\",\"code\":\"NoSuchBucket\"}", false),
                new Probe(200, "{\"statusCode\":\"404\",\"error\":\"Bucket not found\",\"message\":\"Bucket not found\",\"code\":\"NoSuchBucket\"}", false))) {
            var server=com.sun.net.httpserver.HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
            server.createContext("/", exchange -> {
                boolean control=exchange.getRequestURI().getPath().startsWith("/public-bucket/");
                byte[] bytes=control ? new byte[]{1} : probe.body().getBytes(java.nio.charset.StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(control ? 200 : probe.status(), bytes.length);
                exchange.getResponseBody().write(bytes);
                exchange.close();
            });
            server.start();
            try {
                var init=new PrivateBucketInitializer(mock(ObjectStorageClient.class),mock(MediaFileRepository.class),
                        "private-bucket","public-bucket","http://127.0.0.1:"+server.getAddress().getPort());
                if (probe.accepted()) assertThatCode(()->init.run(null)).doesNotThrowAnyException();
                else assertThatThrownBy(()->init.run(null)).isInstanceOf(IllegalStateException.class);
            } finally { server.stop(0); }
        }
    }

}
