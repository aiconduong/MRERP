import re
from urllib.parse import urlsplit, urlunsplit
from rest_framework.exceptions import ValidationError
from documents_domain.access import visible_documents


def available_jds(user):
    if not user.has_perm('documents_domain.view_documents'):
        from documents_domain.models import Document
        return Document.objects.none()
    return visible_documents(user).filter(category='JD MRECOM', scope='company').exclude(external_url='').order_by('title')


def select_jd(user, document_id):
    document = available_jds(user).filter(pk=document_id).first()
    if not document or not document.external_url.startswith('https://'):
        raise ValidationError({'jd_document': 'JD không còn khả dụng hoặc ngoài quyền xem.'})
    return document


def jd_content(document):
    from .static_jds import catalog_entries
    prepared = catalog_entries().get(document.external_url, {}).get('content')
    if prepared:
        return prepared
    from .models import RecruitmentJDContent
    return RecruitmentJDContent.objects.filter(document=document, source_url=document.external_url).values_list('content', flat=True).first() or ''


def original_jd_view_url(url):
    try:
        parts = urlsplit(url)
        host = parts.hostname or ''
        if (parts.scheme != 'https' or not host.endswith('.larksuite.com')
                or parts.username or parts.password or parts.port not in (None, 443)
                or not re.fullmatch(r'/docx/[A-Za-z0-9]+', parts.path)):
            return ''
    except ValueError:
        return ''
    return urlunsplit(('https', host, parts.path, '', ''))
