"""Real HTTP + isolated SQLite integration tests. Run: python -m unittest discover -s tests -v"""
import json
import tempfile
import threading
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from server import Store, estimate_level, make_server, today


class IntegrationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / 'test.db'
        self.server = make_server(self.path, 0)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f'http://127.0.0.1:{self.server.server_port}'

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.temp.cleanup()

    def request(self, path, method='GET', data=None, headers=None):
        req = Request(self.base + path, method=method,
                      data=json.dumps(data).encode() if data is not None else None,
                      headers=headers or {'Content-Type': 'application/json'})
        try:
            response = urlopen(req)
        except HTTPError as error:
            response = error
        with response:
            raw = response.read()
            return response.status, json.loads(raw) if response.headers.get_content_type() == 'application/json' else raw

    def word(self, name='urban'):
        return self.request('/api/words', 'POST', {'word': name, 'meaning': '城市的', 'context': 'Urban nature is welcome.'})[1]

    def test_complete_learning_loop_and_persistence(self):
        status, articles = self.request('/api/articles')
        self.assertEqual(status, 200)
        self.assertEqual(len(articles), 4)
        self.assertEqual(self.request('/api/stats')[1]['words'], 0)
        data = {'title': 'My imported article', 'body': 'A garden is a place where people can meet and learn about the natural world while sharing their knowledge and looking after young plants together.'}
        status, article = self.request('/api/articles', 'POST', data)
        self.assertEqual(status, 200)
        self.assertIn(article['level'], ['B1', 'B2', 'C1'])
        self.assertEqual(self.request('/api/lookup?word=urban')[1]['meaning'], 'adj. 城市的；与城市有关的')
        word = self.word()
        self.request(f"/api/articles/{article['id']}/progress", 'POST', {'progress': 100, 'seconds': 35})
        self.assertEqual(self.request('/api/checkin', 'POST', {})[0], 200)
        self.assertEqual(self.request(f"/api/words/{word['id']}/review", 'POST', {'rating': 'good'})[1]['interval_days'], 2)
        stats = self.request('/api/stats')[1]
        self.assertEqual((stats['completed'], stats['words'], stats['reviews'], stats['due'], stats['checkin_days']), (1,1,1,0,1))
        reopened = Store(self.path)
        self.assertEqual(len(reopened.handle('GET','/api/articles',{},{})), 5)
        self.assertEqual(reopened.handle('GET','/api/stats',{}, {})['completed'], 1)

    def test_import_validation(self):
        for data in [{'title':'', 'body':'word ' * 30}, {'title':'A','body':'too short'}, {'title':'A','body':'word ' * 30, 'level':'Z9'}, {'title':'A','body':'word ' * 30,'source':3}]:
            self.assertEqual(self.request('/api/articles','POST',data)[0],400)

    def test_progress_monotonic_and_bounded(self):
        self.assertEqual(self.request('/api/articles/1/progress','POST',{'progress':75,'seconds':10})[0],200)
        self.request('/api/articles/1/progress','POST',{'progress':20,'seconds':10})
        self.assertEqual(self.request('/api/articles')[1][0]['progress'],75)
        for value in [-1,101,1.5,True]:
            self.assertEqual(self.request('/api/articles/1/progress','POST',{'progress':value,'seconds':0})[0],400)
        self.assertEqual(self.request('/api/articles/1/progress','POST',{'progress':80,'seconds':121})[0],400)

    def test_duplicate_word_preserves_schedule(self):
        word = self.word()
        self.request(f"/api/words/{word['id']}/review",'POST',{'rating':'easy'})
        self.word('URBAN')
        words = self.request('/api/words')[1]
        self.assertEqual(len(words),1)
        self.assertEqual(words[0]['repetitions'],1)
        self.assertEqual(words[0]['interval_days'],4)

    def test_unknown_word_and_forms(self):
        self.assertFalse(self.request('/api/lookup?word=unlistedword')[1]['found'])
        self.assertEqual(self.request('/api/lookup?word=residents')[1]['lemma'],'resident')
        self.assertEqual(self.request('/api/lookup?word=maintained')[1]['lemma'],'maintain')
        self.assertEqual(self.request('/api/lookup?word=%3Cscript%3E')[0],400)

    def test_review_due_dates_and_duplicate_prevention(self):
        for rating, gap in [('again',1),('good',2),('easy',4)]:
            word = self.word('word ' + rating)
            status, result = self.request(f"/api/words/{word['id']}/review",'POST',{'rating':rating})
            self.assertEqual(status,200)
            self.assertEqual(result['due_date'],(date.fromisoformat(today()) + timedelta(days=gap)).isoformat())
            self.assertEqual(self.request(f"/api/words/{word['id']}/review",'POST',{'rating':rating})[0],400)
        self.assertEqual(self.request('/api/stats')[1]['reviews'],3)

    def test_review_growth_and_lapse(self):
        word = self.word()
        path = f"/api/words/{word['id']}/review"
        with self.server.store.db() as db:
            db.execute('UPDATE vocabulary SET interval_days=20 WHERE id=?',(word['id'],))
        self.assertEqual(self.request(path,'POST',{'rating':'easy'})[1]['interval_days'],60)
        self.assertEqual(self.request('/api/words')[1][0]['mastery'],'mastered')
        with self.server.store.db() as db:
            db.execute('UPDATE vocabulary SET due_date=? WHERE id=?',(today(),word['id']))
        self.assertEqual(self.request(path,'POST',{'rating':'again'})[1]['interval_days'],1)
        self.assertEqual(self.request('/api/words')[1][0]['mastery'],'learning')

    def test_checkin_requires_activity_and_is_idempotent(self):
        self.assertEqual(self.request('/api/checkin','POST',{})[0],400)
        self.request('/api/articles/1/progress','POST',{'progress':20,'seconds':30})
        self.request('/api/checkin','POST',{})
        stats = self.request('/api/checkin','POST',{})[1]
        self.assertEqual(stats['checkin_days'],1)
        self.assertEqual(stats['streak'],1)

    def test_streak_across_month_boundary(self):
        with self.server.store.db() as db:
            for day in ['2026-10-30','2026-10-31','2026-11-01']:
                db.execute('INSERT INTO activity(day,checked) VALUES (?,1)',(day,))
        with patch('server.today',return_value='2026-11-02'):
            self.assertEqual(self.request('/api/stats')[1]['streak'],3)
        with patch('server.today',return_value='2026-11-03'):
            self.assertEqual(self.request('/api/stats')[1]['streak'],0)

    def test_mastery_delete_export_and_no_reseed(self):
        word = self.word()
        self.assertEqual(self.request(f"/api/words/{word['id']}",'PATCH',{'mastery':'mastered'})[0],200)
        self.assertEqual(self.request('/api/stats')[1]['mastered'],1)
        self.assertEqual(self.request(f"/api/words/{word['id']}",'PATCH',{'mastery':'invalid'})[0],400)
        backup = self.request('/api/export')[1]
        self.assertEqual(backup['version'],1)
        self.assertEqual(len(backup['vocabulary']),1)
        for article in self.request('/api/articles')[1]:
            self.request(f"/api/articles/{article['id']}",'DELETE')
        self.assertEqual(len(Store(self.path).handle('GET','/api/articles',{},{})),0)
        self.assertEqual(len(self.request('/api/words')[1]),1)
        self.assertEqual(self.request(f"/api/words/{word['id']}",'DELETE')[0],200)
        self.assertEqual(self.request('/api/stats')[1]['words'],0)

    def test_local_security_and_path_allowlist(self):
        self.assertEqual(self.request('/api/checkin','POST',{}, {'Content-Type':'application/json','Origin':'https://example.com'})[0],403)
        self.assertEqual(self.request('/api/stats',headers={'Host':'evil.example'})[0],403)
        self.assertEqual(self.request('/api/checkin','POST',{}, {'Content-Type':'text/plain'})[0],415)
        for path in ['/server.py','/data/readscope.db','/../server.py','/api/articles/999/progress']:
            self.assertEqual(self.request(path)[0],404)
        self.assertEqual(self.request('/')[0],200)

    def test_malformed_body_and_invalid_payload(self):
        self.assertEqual(self.request('/api/words','POST',['not an object'])[0],400)
        self.assertEqual(self.request('/api/words','POST',{'word':'urban','meaning':''})[0],400)
        self.assertEqual(self.request('/api/words','POST',{'word':'urban','meaning':'a','context':123})[0],400)
        self.assertIn(estimate_level('Short words. Easy words.'),('B1','B2','C1'))


if __name__ == '__main__':
    unittest.main()
