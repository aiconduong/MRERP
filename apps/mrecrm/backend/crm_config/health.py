from django.db import connection
from django.http import JsonResponse


def readiness(request):
    if request.method not in {'GET', 'HEAD'}:
        return JsonResponse({'ready':False}, status=405)
    try:
        with connection.cursor() as cursor:
            cursor.execute('SELECT 1')
            ready = cursor.fetchone() == (1,)
    except Exception:
        ready = False
    return JsonResponse({'ready':ready},status=200 if ready else 503, headers={'Cache-Control':'no-store'})
