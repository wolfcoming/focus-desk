package com.focusdesk.sync.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.focusdesk.sync.domain.SyncRecord;
import com.focusdesk.sync.repo.SyncRecordRepository;
import com.focusdesk.sync.web.ApiException;
import com.focusdesk.sync.web.dto.SyncDtos.SyncChange;
import com.focusdesk.sync.web.dto.SyncDtos.SyncPullResponse;
import com.focusdesk.sync.web.dto.SyncDtos.SyncPushRequest;
import com.focusdesk.sync.web.dto.SyncDtos.SyncPushResponse;
import com.focusdesk.sync.web.dto.SyncDtos.SyncPushResult;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SyncService {
  private static final Set<String> ALLOWED = Set.of(
      "projects",
      "subprojects",
      "items",
      "today_slots",
      "today_completions",
      "daily_marks",
      "work_logs",
      "idea_tags",
      "subproject_attachments",
      "quota_configs",
      "quota_days",
      "note_nodes"
  );

  private final SyncRecordRepository records;
  private final ObjectMapper objectMapper;

  public SyncService(SyncRecordRepository records, ObjectMapper objectMapper) {
    this.records = records;
    this.objectMapper = objectMapper;
  }

  @Transactional
  public synchronized SyncPushResponse push(Long userId, SyncPushRequest request) {
    List<SyncPushResult> results = new ArrayList<>();
    for (SyncChange change : request.changes()) {
      String collection = normalizeCollection(change.collection());
      String clientId = change.clientId().trim();
      if (clientId.isEmpty() || clientId.length() > 64) {
        throw new ApiException(HttpStatus.BAD_REQUEST, "clientId 无效");
      }

      SyncRecord record = records
          .findByUserIdAndCollectionAndClientId(userId, collection, clientId)
          .orElseGet(SyncRecord::new);

      Instant clientTime = change.updatedAt() == null ? Instant.now() : change.updatedAt();
      Instant previousClientTime = readClientUpdatedAt(record);
      if (record.getId() != null
          && previousClientTime != null
          && previousClientTime.isAfter(clientTime)) {
        results.add(new SyncPushResult(collection, clientId, record.getUpdatedAt(), "rejected_stale", toChange(record)));
        continue;
      }

      Instant serverTime = Instant.now();
      record.setUserId(userId);
      record.setCollection(collection);
      record.setClientId(clientId);
      record.setUpdatedAt(serverTime);
      if (change.deleted()) {
        record.setDeletedAt(serverTime);
        var deletePayload = objectMapper.createObjectNode();
        deletePayload.put("updatedAt", clientTime.toString());
        record.setPayload(writePayload(deletePayload));
      } else {
        record.setDeletedAt(null);
        record.setPayload(writePayload(payloadWithClientStamp(change.payload(), clientTime)));
      }
      records.save(record);
      results.add(new SyncPushResult(collection, clientId, serverTime, "accepted", null));
    }
    return new SyncPushResponse(results, Instant.now());
  }

  @Transactional(readOnly = true)
  public synchronized SyncPullResponse pull(Long userId, Instant since) {
    Instant cursor = since == null ? Instant.EPOCH : since;
    Instant snapshot = Instant.now();
    List<SyncChange> changes = records
        .findByUserIdAndUpdatedAtGreaterThanAndUpdatedAtLessThanEqualOrderByUpdatedAtAsc(userId, cursor, snapshot)
        .stream()
        .map(this::toChange)
        .toList();
    return new SyncPullResponse(changes, snapshot);
  }

  private SyncChange toChange(SyncRecord record) {
    boolean deleted = record.getDeletedAt() != null;
    JsonNode payload;
    try {
      payload = record.getPayload() == null || record.getPayload().isBlank()
          ? objectMapper.createObjectNode()
          : objectMapper.readTree(record.getPayload());
    } catch (JsonProcessingException ex) {
      payload = objectMapper.createObjectNode();
    }
    if (!payload.isObject()) {
      payload = objectMapper.createObjectNode();
    }
    if (deleted && (payload.get("updatedAt") == null || payload.get("updatedAt").isNull())) {
      ((ObjectNode) payload).put("updatedAt", record.getUpdatedAt().toString());
    }
    return new SyncChange(
        record.getCollection(),
        record.getClientId(),
        record.getUpdatedAt(),
        deleted,
        payload
    );
  }

  private JsonNode payloadWithClientStamp(JsonNode payload, Instant clientTime) {
    ObjectNode object = payload != null && payload.isObject()
        ? ((ObjectNode) payload).deepCopy()
        : objectMapper.createObjectNode();
    object.put("updatedAt", clientTime.toString());
    return object;
  }

  private String normalizeCollection(String raw) {
    String collection = raw == null ? "" : raw.trim();
    if (!ALLOWED.contains(collection)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "不支持的 collection: " + collection);
    }
    return collection;
  }

  private String writePayload(JsonNode payload) {
    try {
      return objectMapper.writeValueAsString(payload == null ? objectMapper.createObjectNode() : payload);
    } catch (JsonProcessingException ex) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "payload 无法序列化");
    }
  }

  private Instant readClientUpdatedAt(SyncRecord record) {
    if (record.getId() == null || record.getPayload() == null || record.getPayload().isBlank()) {
      return null;
    }
    try {
      JsonNode node = objectMapper.readTree(record.getPayload());
      JsonNode updatedAt = node.get("updatedAt");
      if (updatedAt != null && updatedAt.isTextual() && !updatedAt.asText().isBlank()) {
        return parseClientInstant(updatedAt.asText());
      }
    } catch (Exception ignored) {
      // fall through
    }
    return record.getUpdatedAt();
  }

  /** Accept both Instant (Z) and OffsetDateTime (+08:00) client stamps. */
  private Instant parseClientInstant(String raw) {
    try {
      return Instant.parse(raw);
    } catch (Exception ignored) {
      return java.time.OffsetDateTime.parse(raw).toInstant();
    }
  }
}
