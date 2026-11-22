package com.socialapp.media.storage;
import org.junit.jupiter.api.Test;
import com.socialapp.media.config.S3StorageConfig;
import java.net.*;
import java.io.*;
import java.util.concurrent.ConcurrentHashMap;
import static org.assertj.core.api.Assertions.*;
class S3PrivateWireTest {
    @Test void realS3SdkUploadsAndStreamsFromPrivateBucketWhileAnonymousReadFails() throws Exception {
        var objects=new ConcurrentHashMap<String,byte[]>();
        var server=com.sun.net.httpserver.HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/",exchange->{
            try {
                String auth=exchange.getRequestHeaders().getFirst("Authorization"),path=exchange.getRequestURI().getPath();
                if(auth==null || !auth.startsWith("AWS4-HMAC-SHA256")){exchange.sendResponseHeaders(403,-1);return;}
                switch(exchange.getRequestMethod()) {
                    case "HEAD" -> exchange.sendResponseHeaders(200,-1);
                    case "PUT" -> {objects.put(path,decode(exchange.getRequestBody().readAllBytes(),exchange.getRequestHeaders().getFirst("Content-Encoding")));exchange.sendResponseHeaders(200,-1);}
                    case "GET" -> {var bytes=objects.get(path);exchange.getResponseHeaders().set("Content-Type","image/png");exchange.sendResponseHeaders(200,bytes.length);exchange.getResponseBody().write(bytes);}
                    case "DELETE" -> {objects.remove(path);exchange.sendResponseHeaders(204,-1);}
                    default -> exchange.sendResponseHeaders(405,-1);
                }
            }finally{exchange.close();}
        });server.start();
        String endpoint="http://127.0.0.1:"+server.getAddress().getPort();
        try(var client=new S3StorageConfig().s3Client(endpoint,"us-east-1","fixture-access","fixture-secret")) {
            var storage=new S3ObjectStorageClient(client);storage.initializePrivateBucket("private-media");
            byte[] payload=new byte[]{1,2,3,4};
            storage.putObject("private-media","POST/image.png",new ByteArrayInputStream(payload),payload.length,"image/png");
            try(var input=storage.getObject("private-media","POST/image.png")){assertThat(input.readAllBytes()).isEqualTo(payload);}
            var anonymous=java.net.http.HttpClient.newHttpClient().send(java.net.http.HttpRequest.newBuilder(URI.create(endpoint+"/private-media/POST/image.png")).GET().build(),java.net.http.HttpResponse.BodyHandlers.discarding());
            assertThat(anonymous.statusCode()).isEqualTo(403);
            storage.removeObject("private-media","POST/image.png");assertThat(objects).isEmpty();
        }finally{server.stop(0);}
    }
    private static byte[] decode(byte[] bytes,String encoding) throws IOException {
        if(encoding==null || !encoding.contains("aws-chunked")) return bytes;
        var output=new ByteArrayOutputStream();int offset=0;
        while(offset<bytes.length) {
            int end=offset;while(end+1<bytes.length && !(bytes[end]==13 && bytes[end+1]==10))end++;
            String line=new String(bytes,offset,end-offset,java.nio.charset.StandardCharsets.US_ASCII);
            int size=Integer.parseInt(line.split(";",2)[0],16);if(size==0)break;
            offset=end+2;output.write(bytes,offset,size);offset+=size+2;
        }
        return output.toByteArray();
    }

}
