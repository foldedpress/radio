#!/usr/bin/env python3
"""로컬 점검용 정적 서버. getfqdn 역조회를 건너뛴다."""
import http.server, socketserver, sys, os, functools
os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
class S(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    def server_bind(self):
        socketserver.TCPServer.server_bind(self); self.server_name, self.server_port = '127.0.0.1', self.server_address[1]
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory='.')
S(('127.0.0.1', int(sys.argv[1]) if len(sys.argv) > 1 else 8731), H).serve_forever()
