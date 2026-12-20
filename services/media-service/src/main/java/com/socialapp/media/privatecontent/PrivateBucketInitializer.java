package com.socialapp.media.privatecontent;

import com.socialapp.media.storage.ObjectStorageClient;
import com.socialapp.media.repository.MediaFileRepository;
import com.socialapp.media.entity.MediaPurpose;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.UUID;

@Component
public class PrivateBucketInitializer implements ApplicationRunner {
    private final ObjectStorageClient storage;
    private final MediaFileRepository repository;
    private final String privateBucket, publicBucket, publicEndpoint;
    public PrivateBucketInitializer(ObjectStorageClient storage,MediaFileRepository repository,
            @Value("${media.private-bucket:}") String privateBucket,@Value("${minio.bucket}") String publicBucket,
            @Value("${minio.public-endpoint}") String publicEndpoint) {
        this.storage=storage;this.repository=repository;this.privateBucket=privateBucket;
        this.publicBucket=publicBucket;this.publicEndpoint=publicEndpoint;
    }
    @Override public void run(ApplicationArguments arguments) throws Exception {
        if(privateBucket.isBlank()) return; // Leave only Post uploads unavailable until private storage is configured.
        if(privateBucket.equals(publicBucket) || !privateBucket.matches("[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]"))
            throw new IllegalStateException("Post media requires a separate private bucket");
        if(repository.countByPurposeAndStorageBucketIsNull(MediaPurpose.POST)>0
                || repository.countByPurposeAndStorageBucketNot(MediaPurpose.POST,privateBucket)>0)
            throw new IllegalStateException("Legacy Post media must be migrated before private storage cutover");
        storage.initializePublicBucket(publicBucket);
        storage.initializePrivateBucket(privateBucket);
        String key="privacy-probe/"+UUID.randomUUID();
        byte[] canary=new byte[]{1};
        var client=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NEVER).build();
        String base=publicEndpoint.replaceAll("/$","");
        storage.putObject(publicBucket,key,new ByteArrayInputStream(canary),1,"application/octet-stream");
        try {
            // Positive control prevents a wrong endpoint (always 404) from proving privacy.
            var publicRequest=HttpRequest.newBuilder(URI.create(base+"/"+publicBucket+"/"+key))
                .timeout(Duration.ofSeconds(5)).header("Range","bytes=0-0").GET().build();
            var control=client.send(publicRequest,HttpResponse.BodyHandlers.ofByteArray());
            if((control.statusCode()!=200 && control.statusCode()!=206) || !java.util.Arrays.equals(canary,control.body()))
                throw new IllegalStateException("Public delivery endpoint could not be verified");
            storage.putObject(privateBucket,key,new ByteArrayInputStream(canary),1,"application/octet-stream");
            try {
                var request=HttpRequest.newBuilder(URI.create(base+"/"+privateBucket+"/"+key)).timeout(Duration.ofSeconds(5)).GET().build();
                var response=client.send(request,HttpResponse.BodyHandlers.ofByteArray());
                boolean denied=response.statusCode()==401 || response.statusCode()==403 || response.statusCode()==404;
                if(response.statusCode()==400) {
                    try {
                        // Supabase wraps its missing/private bucket 404 in an HTTP 400 response.
                        var error=new com.fasterxml.jackson.databind.ObjectMapper().readTree(response.body());
                        denied=error!=null && "404".equals(error.path("statusCode").asText())
                                && "NoSuchBucket".equals(error.path("code").asText());
                    } catch(java.io.IOException ignored) { /* An unrecognized error cannot prove privacy. */ }
                }
                if(!denied)
                    throw new IllegalStateException("Private bucket is anonymously readable or could not be verified");
            } finally {storage.removeObject(privateBucket,key);}
        } finally {storage.removeObject(publicBucket,key);}
    }
}
