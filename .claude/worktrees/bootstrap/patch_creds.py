#!/usr/bin/env python3
"""Patch HTTP credentials (and any other) on an n8n workflow via the public REST API."""
from __future__ import annotations

import json
import sys
import urllib.request
from typing import Optional

API_BASE = "https://alma.n8n.almaconvert.com.br/api/v1"
API_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJkMjFkMGQ5NC0xY2NhLTQxYzMtODZmZC05MzFkZmY4YTRmYzgiLCJpc3MiOiJuOG4iLCJhdWQiOiJwdWJsaWMtYXBpIiwianRpIjoiMWEwMWQxYzEtNTM0NS00MzQyLTg1NjAtZTlmMjAzYjI5ODZlIiwiaWF0IjoxNzgwMDA0NDY4fQ.t_t-UvjcFncRBh6Xy1juib22muoO052-NNa4e7HmR4Y"

CRED_BY_NAME = {
    "chatwoot": {"id": "HKjQnZUMFIs77tK7", "name": "chatwoot", "type": "httpHeaderAuth"},
    "supabase": {"id": "OlL4VlfoQCVs4XZa", "name": "supabase", "type": "postgres"},
    "redis": {"id": "rBE91EYvVz0Osv7g", "name": "redis", "type": "redis"},
    "openai": {"id": "HetgYgmjuGiu5WMU", "name": "openai", "type": "openAiApi"},
    "anthropic": {"id": "BEJJve3Q6xPSO3hI", "name": "anthropic", "type": "anthropicApi"},
    "elevenlabs": {"id": "a3dJIR2eQQP91SPf", "name": "elevenlabs", "type": "httpHeaderAuth"},
    "meta_admin": {"id": "LWLPiJaPKGKwNGTn", "name": "meta_admin", "type": "httpBearerAuth"},
}


def api(method: str, path: str, body=None):
    url = API_BASE + path
    headers = {"X-N8N-API-KEY": API_KEY, "Content-Type": "application/json", "Accept": "application/json"}
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())


def patch_workflow(workflow_id: str, node_creds: dict, parameter_overrides: Optional[dict] = None,
                    error_workflow_id: Optional[str] = None):
    """node_creds: { node_name: { cred_key: cred_canonical_name } }
       parameter_overrides: { node_name: { jsonpointer: value } } applied via mutation on parameters
    """
    wf = api("GET", f"/workflows/{workflow_id}")
    for n in wf["nodes"]:
        if n["name"] in node_creds:
            creds = {}
            for cred_key, cred_name in node_creds[n["name"]].items():
                c = CRED_BY_NAME[cred_name]
                creds[cred_key] = {"id": c["id"], "name": c["name"]}
            n["credentials"] = creds
        if parameter_overrides and n["name"] in parameter_overrides:
            for path, val in parameter_overrides[n["name"]].items():
                # simplistic: set top-level parameter key
                n["parameters"][path] = val
    payload = {
        "name": wf["name"],
        "nodes": wf["nodes"],
        "connections": wf["connections"],
        "settings": wf.get("settings") or {"executionOrder": "v1"},
    }
    if error_workflow_id:
        payload["settings"]["errorWorkflow"] = error_workflow_id
    result = api("PUT", f"/workflows/{workflow_id}", payload)
    return result.get("id"), result.get("updatedAt")


if __name__ == "__main__":
    workflow_id = sys.argv[1]
    spec = json.loads(sys.argv[2])
    err_wf = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else None
    overrides = json.loads(sys.argv[4]) if len(sys.argv) > 4 and sys.argv[4] else None
    wid, ts = patch_workflow(workflow_id, spec, overrides, err_wf)
    print("OK", wid, ts)
