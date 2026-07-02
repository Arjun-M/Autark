import http from "http";

export interface Request {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body?: string;
}

export interface Response {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export type RouteHandler = (req: Request, params: Record<string, string>) => Promise<Response> | Response;

interface Route {
  method: string;
  pattern: string;
  handler: RouteHandler;
}

export class Router {
  private routes: Route[] = [];

  add(method: string, pattern: string, handler: RouteHandler): void {
    this.routes.push({ method, pattern, handler });
  }

  get(pattern: string, handler: RouteHandler): void {
    this.add("GET", pattern, handler);
  }

  post(pattern: string, handler: RouteHandler): void {
    this.add("POST", pattern, handler);
  }

  handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const url = req.url || "/";
    const method = req.method || "GET";
    
    let body = "";
    req.on("data", chunk => body += chunk);

    req.on("end", () => {
      const parsedUrl = new URL(url, "http://localhost");
      
      for (const route of this.routes) {
        if (route.method !== method) continue;
        if (this.matchPath(route.pattern, parsedUrl.pathname)) {
          const request: Request = {
            method,
            url,
            headers: req.headers as Record<string, string>,
            body,
          };
          const params = this.extractParams(route.pattern, parsedUrl.pathname);
          
          Promise.resolve(route.handler(request, params))
            .then(response => {
              res.writeHead(response.statusCode, response.headers);
              res.end(response.body);
            })
            .catch((err: Error) => {
              res.writeHead(500, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ error: String(err) }));
            });
          return;
        }
      }

      res.writeHead(404);
      res.end("Not Found");
    });
  }

  private matchPath(pattern: string, pathname: string): boolean {
    const patternParts = pattern.split("/").filter(Boolean);
    const pathParts = pathname.split("/").filter(Boolean);
    
    if (patternParts.length !== pathParts.length) return false;
    
    return patternParts.every((part, i) => 
      part.startsWith(":") || part === pathParts[i]
    );
  }

  private extractParams(pattern: string, pathname: string): Record<string, string> {
    const params: Record<string, string> = {};
    const patternParts = pattern.split("/").filter(Boolean);
    const pathParts = pathname.split("/").filter(Boolean);
    
    patternParts.forEach((part, i) => {
      if (part.startsWith(":")) {
        params[part.slice(1)] = pathParts[i];
      }
    });
    
    return params;
  }
}

export function jsonResponse(data: unknown, status = 200): Response {
  return {
    statusCode: status,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  };
}

export function textResponse(text: string, status = 200): Response {
  return {
    statusCode: status,
    headers: { "Content-Type": "text/plain" },
    body: text,
  };
}

export function htmlResponse(html: string, status = 200): Response {
  return {
    statusCode: status,
    headers: { "Content-Type": "text/html" },
    body: html,
  };
}